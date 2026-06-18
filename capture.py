"""
capture.py
==========
Student registration module for the Face-Recognition Attendance System.

Workflow:
  1. Prompt for student name and roll number.
  2. Auto-assign the next available label_id from the database.
  3. Add the student record to the database.
  4. Open the webcam and apply Haar Cascade face detection.
  5. Crop detected faces and save 30 grayscale samples under:
        dataset/face.<label_id>.<sample_index>.jpg
  6. Release the webcam when done.

Usage:
    python capture.py
"""

import cv2
import os
import sys

# ---------------------------------------------------------------------------
# Ensure database module is importable even when run from another directory
# ---------------------------------------------------------------------------
sys.path.insert(0, os.path.dirname(__file__))
from database import init_db, add_student, get_next_label_id

# ---------------------------------------------------------------------------
# Paths & constants
# ---------------------------------------------------------------------------
BASE_DIR    = os.path.dirname(os.path.abspath(__file__))
DATASET_DIR = os.path.join(BASE_DIR, "dataset")
CASCADE_PATH = cv2.data.haarcascades + "haarcascade_frontalface_default.xml"

NUM_SAMPLES      = 30      # number of face crops to collect per student
FRAME_SCALE      = 1.3     # scale factor for face detector
MIN_NEIGHBORS    = 5       # minimum neighbours for a detection to count
MIN_FACE_SIZE    = (60, 60)  # ignore tiny false-positive detections
DISPLAY_WIDTH    = 640
DISPLAY_HEIGHT   = 480


def ensure_dataset_dir() -> None:
    """Create the dataset directory if it doesn't exist."""
    os.makedirs(DATASET_DIR, exist_ok=True)
    print(f"[capture] Dataset directory: {DATASET_DIR}")


def get_face_detector() -> cv2.CascadeClassifier:
    """Load the Haar Cascade classifier for frontal faces."""
    if not os.path.exists(CASCADE_PATH):
        raise FileNotFoundError(
            f"Haar Cascade file not found at: {CASCADE_PATH}\n"
            "Make sure OpenCV is installed correctly."
        )
    detector = cv2.CascadeClassifier(CASCADE_PATH)
    print(f"[capture] Haar Cascade loaded from: {CASCADE_PATH}")
    return detector


def register_student() -> tuple[int, str]:
    """
    Prompt the user for student details, persist to DB, and return
    (label_id, student_name).
    """
    print("\n========== Student Registration ==========")
    name = input("Enter student name        : ").strip()
    roll = input("Enter roll / enrolment No : ").strip()

    if not name or not roll:
        print("[capture] Name and roll number cannot be empty. Exiting.")
        sys.exit(1)

    init_db()
    label_id = get_next_label_id()
    add_student(label_id, name, roll)
    print(f"[capture] Registered '{name}' with label_id={label_id}.")
    return label_id, name


def capture_faces(label_id: int, student_name: str) -> None:
    """
    Open the webcam and collect NUM_SAMPLES cropped face images for the student.

    Images are saved as:
        dataset/face.<label_id>.<sample_index>.jpg
    """
    ensure_dataset_dir()
    detector   = get_face_detector()

    cam = cv2.VideoCapture(0, cv2.CAP_DSHOW)   # CAP_DSHOW avoids MSMF latency on Windows
    if not cam.isOpened():
        print("[capture] ERROR: Cannot open webcam. Check device index or permissions.")
        sys.exit(1)

    cam.set(cv2.CAP_PROP_FRAME_WIDTH,  DISPLAY_WIDTH)
    cam.set(cv2.CAP_PROP_FRAME_HEIGHT, DISPLAY_HEIGHT)

    sample_count = 0
    print(f"\n[capture] Camera open. Collecting {NUM_SAMPLES} samples for '{student_name}'.")
    print("[capture] Look at the camera. Press 'q' to abort early.\n")

    while sample_count < NUM_SAMPLES:
        ret, frame = cam.read()
        if not ret:
            print("[capture] Frame grab failed. Retrying...")
            continue

        gray  = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
        faces = detector.detectMultiScale(
            gray,
            scaleFactor=FRAME_SCALE,
            minNeighbors=MIN_NEIGHBORS,
            minSize=MIN_FACE_SIZE,
        )

        for (x, y, w, h) in faces:
            sample_count += 1
            face_crop = gray[y : y + h, x : x + w]

            # Save the cropped face
            filename = os.path.join(
                DATASET_DIR, f"face.{label_id}.{sample_count}.jpg"
            )
            cv2.imwrite(filename, face_crop)

            # Draw rectangle & progress on the live feed
            cv2.rectangle(frame, (x, y), (x + w, y + h), (0, 220, 90), 2)
            progress_text = f"Captured: {sample_count}/{NUM_SAMPLES}"
            cv2.putText(
                frame, progress_text,
                (10, 30), cv2.FONT_HERSHEY_SIMPLEX, 0.9, (0, 220, 90), 2
            )
            print(f"\r[capture] {progress_text}", end="", flush=True)

            if sample_count >= NUM_SAMPLES:
                break   # stop processing more faces in this frame

        cv2.imshow(f"Registering: {student_name}  [press q to abort]", frame)

        key = cv2.waitKey(1) & 0xFF
        if key == ord("q"):
            print("\n[capture] Aborted by user.")
            break

    cam.release()
    cv2.destroyAllWindows()
    print(f"\n[capture] Done! {sample_count} sample(s) saved to '{DATASET_DIR}'.")


# ---------------------------------------------------------------------------
# Entry point
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    label_id, student_name = register_student()
    capture_faces(label_id, student_name)
