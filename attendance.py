"""
attendance.py
=============
Real-time face recognition + attendance logging module.

Workflow:
  1. Train (or load cached) an LBPH face recognizer on all images in dataset/.
  2. Open the webcam for live video.
  3. For each frame, detect faces with Haar Cascade.
  4. Pass each face crop to the recognizer.
  5. If confidence is below the threshold → student identified.
     - Mark attendance in the DB (once per day per student).
  6. Overlay name / confidence / status on the video frame.
  7. Press 'q' to quit.

Usage:
    python attendance.py
"""

import cv2
import os
import sys
import numpy as np
import time

# ---------------------------------------------------------------------------
# Ensure local modules resolve correctly
# ---------------------------------------------------------------------------
sys.path.insert(0, os.path.dirname(__file__))
from database import init_db, get_student_by_label, log_attendance, already_marked_today

# ---------------------------------------------------------------------------
# Paths & tuning constants
# ---------------------------------------------------------------------------
BASE_DIR      = os.path.dirname(os.path.abspath(__file__))
DATASET_DIR   = os.path.join(BASE_DIR, "dataset")
MODEL_PATH    = os.path.join(BASE_DIR, "trainer", "trained_model.yml")
CASCADE_PATH  = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"

CONFIDENCE_THRESHOLD = 60   # lower = stricter; LBPH: 0 (perfect) to ~100+
FRAME_SCALE          = 1.3
MIN_NEIGHBORS        = 5
MIN_FACE_SIZE        = (60, 60)
DISPLAY_WIDTH        = 800
DISPLAY_HEIGHT       = 600

# Cooldown prevents marking the same student more than once every N seconds
# in a single session (the DB guard handles the per-day logic).
MARK_COOLDOWN_SEC = 5


# ---------------------------------------------------------------------------
# Training helpers
# ---------------------------------------------------------------------------

def load_training_data() -> tuple[list[np.ndarray], list[int]]:
    """
    Read face images from DATASET_DIR.

    Expected filename format:  face.<label_id>.<sample_index>.jpg

    Returns:
        (faces, labels) lists ready for cv2 recognizer training.
    """
    if not os.path.isdir(DATASET_DIR):
        raise FileNotFoundError(
            f"Dataset directory not found: {DATASET_DIR}\n"
            "Run capture.py first to register students."
        )

    faces, labels = [], []
    for filename in os.listdir(DATASET_DIR):
        if not filename.lower().endswith(".jpg"):
            continue
        parts = filename.split(".")
        if len(parts) < 3:
            continue  # unexpected filename pattern – skip

        try:
            label_id = int(parts[1])
        except ValueError:
            continue

        img_path = os.path.join(DATASET_DIR, filename)
        img      = cv2.imread(img_path, cv2.IMREAD_GRAYSCALE)
        if img is None:
            print(f"[attendance] Warning: cannot read {img_path}, skipping.")
            continue
        faces.append(img)
        labels.append(label_id)

    if not faces:
        raise RuntimeError(
            "No training images found in dataset/.\n"
            "Run capture.py to collect face samples first."
        )
    print(f"[attendance] Loaded {len(faces)} training image(s).")
    return faces, labels


def train_or_load_model() -> cv2.face.LBPHFaceRecognizer:
    """
    Train an LBPH model on the dataset images, cache it to disk,
    and return the trained recognizer.

    If a cached model already exists AND the dataset hasn't been updated
    since it was last trained, the cached model is loaded directly.
    """
    recognizer = cv2.face.LBPHFaceRecognizer_create()

    trainer_dir = os.path.dirname(MODEL_PATH)
    os.makedirs(trainer_dir, exist_ok=True)

    # Check whether the cached model is newer than all dataset files
    use_cache = False
    if os.path.exists(MODEL_PATH):
        model_mtime   = os.path.getmtime(MODEL_PATH)
        dataset_files = [
            os.path.join(DATASET_DIR, f)
            for f in os.listdir(DATASET_DIR)
            if f.lower().endswith(".jpg")
        ]
        if dataset_files:
            newest_sample = max(os.path.getmtime(p) for p in dataset_files)
            use_cache = model_mtime >= newest_sample

    if use_cache:
        print(f"[attendance] Loading cached model from {MODEL_PATH}")
        recognizer.read(MODEL_PATH)
    else:
        print("[attendance] Training LBPH recognizer on dataset images …")
        faces, labels = load_training_data()
        recognizer.train(faces, np.array(labels))
        recognizer.save(MODEL_PATH)
        print(f"[attendance] Model saved to {MODEL_PATH}")

    return recognizer


# ---------------------------------------------------------------------------
# Overlay helpers
# ---------------------------------------------------------------------------

def draw_label(
    frame: np.ndarray,
    text: str,
    origin: tuple[int, int],
    color: tuple[int, int, int] = (0, 255, 0),
    font_scale: float = 0.75,
    thickness: int = 2,
) -> None:
    """Draw a text label with a contrasting dark background for readability."""
    font = cv2.FONT_HERSHEY_SIMPLEX
    (tw, th), baseline = cv2.getTextSize(text, font, font_scale, thickness)
    x, y = origin
    cv2.rectangle(frame, (x, y - th - baseline - 4), (x + tw + 4, y + baseline), (0, 0, 0), cv2.FILLED)
    cv2.putText(frame, text, (x + 2, y - 2), font, font_scale, color, thickness, cv2.LINE_AA)


# ---------------------------------------------------------------------------
# Main scanner loop
# ---------------------------------------------------------------------------

def run_attendance_scanner() -> None:
    """Open the webcam and run the real-time attendance scanner."""
    init_db()

    recognizer = train_or_load_model()
    detector   = cv2.CascadeClassifier(CASCADE_PATH)
    if detector.empty():
        raise FileNotFoundError(f"Haar Cascade not found at: {CASCADE_PATH}")

    cam = cv2.VideoCapture(0, cv2.CAP_DSHOW)
    if not cam.isOpened():
        print("[attendance] ERROR: Cannot open webcam.")
        sys.exit(1)

    cam.set(cv2.CAP_PROP_FRAME_WIDTH,  DISPLAY_WIDTH)
    cam.set(cv2.CAP_PROP_FRAME_HEIGHT, DISPLAY_HEIGHT)

    print("\n[attendance] Scanner running. Press 'q' to quit.\n")

    # Track last-marked time per label to enforce cooldown
    last_marked: dict[int, float] = {}

    # Track status messages to display briefly on screen
    status_msg   = ""
    status_until = 0.0   # epoch time until which the message is shown

    while True:
        ret, frame = cam.read()
        if not ret:
            print("[attendance] Frame grab failed. Retrying …")
            continue

        gray  = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        gray  = cv2.equalizeHist(gray)   # improves recognition under varied lighting

        faces = detector.detectMultiScale(
            gray,
            scaleFactor=FRAME_SCALE,
            minNeighbors=MIN_NEIGHBORS,
            minSize=MIN_FACE_SIZE,
        )

        now = time.time()

        for (x, y, w, h) in faces:
            face_crop  = gray[y : y + h, x : x + w]
            label_id, confidence = recognizer.predict(face_crop)
            recognized = confidence < CONFIDENCE_THRESHOLD

            if recognized:
                student = get_student_by_label(label_id)
                if student:
                    name    = student["name"]
                    box_color = (0, 220, 90)   # green

                    cooldown_ok = (now - last_marked.get(label_id, 0)) > MARK_COOLDOWN_SEC

                    if cooldown_ok:
                        if already_marked_today(student["id"]):
                            status_msg   = f"{name} — Already marked today"
                            status_color = (0, 180, 255)   # amber
                        else:
                            log_attendance(student["id"])
                            last_marked[label_id] = now
                            status_msg   = f"✔ Attendance marked: {name}"
                            status_color = (0, 220, 90)   # green
                            print(f"[attendance] {status_msg}")
                        status_until = now + 3   # show message for 3 seconds
                else:
                    name      = f"Label {label_id} (not in DB)"
                    box_color = (0, 200, 255)   # yellow
            else:
                name      = "Unknown"
                box_color = (0, 0, 220)   # red
                status_color = (0, 0, 220)

            # Draw bounding box
            cv2.rectangle(frame, (x, y), (x + w, y + h), box_color, 2)

            # Name + confidence below the box
            info_text = f"{name}  ({confidence:.1f})"
            draw_label(frame, info_text, (x, y + h + 20), color=box_color)

        # Persistent status banner at the top
        if now < status_until:
            draw_label(frame, status_msg, (10, 35), color=status_color, font_scale=0.85, thickness=2)

        # Instructions at the bottom
        h_frame = frame.shape[0]
        draw_label(
            frame,
            "Face Recognition Attendance  |  press 'q' to quit",
            (10, h_frame - 15),
            color=(200, 200, 200),
            font_scale=0.55,
            thickness=1,
        )

        cv2.imshow("Attendance Scanner", frame)

        if cv2.waitKey(1) & 0xFF == ord("q"):
            break

    cam.release()
    cv2.destroyAllWindows()
    print("[attendance] Scanner stopped.")


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    run_attendance_scanner()
