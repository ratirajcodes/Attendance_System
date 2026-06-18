"""
database.py
===========
Initializes the SQLite database for the Face-Recognition Attendance System.

Tables created:
  - students       : stores registered student info and their face label ID
  - attendance_log : stores timestamped attendance records linked to students
"""

import sqlite3
import os

DB_PATH = os.path.join(os.path.dirname(__file__), "attendance.db")


def get_connection() -> sqlite3.Connection:
    """Return a connection to the attendance database."""
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row          # rows accessible by column name
    conn.execute("PRAGMA foreign_keys = ON")  # enforce FK constraints
    return conn


def init_db() -> None:
    """
    Create all required tables if they do not already exist.
    Safe to call multiple times (idempotent).
    """
    conn = get_connection()
    cursor = conn.cursor()

    # ------------------------------------------------------------------
    # students table
    # ------------------------------------------------------------------
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS students (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            label_id    INTEGER NOT NULL UNIQUE,   -- numeric ID used by the recognizer
            name        TEXT    NOT NULL,
            roll_number TEXT    NOT NULL UNIQUE,
            registered_at DATETIME DEFAULT (datetime('now', 'localtime'))
        )
    """)

    # ------------------------------------------------------------------
    # attendance_log table
    # ------------------------------------------------------------------
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS attendance_log (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            student_id INTEGER NOT NULL,
            timestamp  DATETIME DEFAULT (datetime('now', 'localtime')),
            FOREIGN KEY (student_id) REFERENCES students(id)
        )
    """)

    conn.commit()
    conn.close()
    print("[database] Tables initialised successfully.")


def add_student(label_id: int, name: str, roll_number: str) -> int:
    """
    Insert a new student record.

    Args:
        label_id    : Numeric ID that maps to the face dataset folder.
        name        : Full name of the student.
        roll_number : Unique roll / enrolment number.

    Returns:
        The rowid of the newly inserted student.
    """
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute(
        "INSERT INTO students (label_id, name, roll_number) VALUES (?, ?, ?)",
        (label_id, name, roll_number),
    )
    conn.commit()
    student_id = cursor.lastrowid
    conn.close()
    print(f"[database] Student '{name}' (label={label_id}) added with id={student_id}.")
    return student_id


def get_student_by_label(label_id: int) -> sqlite3.Row | None:
    """Return a student row for the given recognizer label, or None."""
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT * FROM students WHERE label_id = ?", (label_id,))
    row = cursor.fetchone()
    conn.close()
    return row


def get_next_label_id() -> int:
    """Return the next available label_id (max existing + 1, or 1 if empty)."""
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute("SELECT COALESCE(MAX(label_id), 0) + 1 AS next_id FROM students")
    next_id = cursor.fetchone()["next_id"]
    conn.close()
    return next_id


def log_attendance(student_id: int) -> None:
    """
    Write an attendance entry for the given student.

    Args:
        student_id : Primary key of the student in the students table.
    """
    conn = get_connection()
    conn.execute(
        "INSERT INTO attendance_log (student_id) VALUES (?)",
        (student_id,),
    )
    conn.commit()
    conn.close()


def already_marked_today(student_id: int) -> bool:
    """
    Check whether attendance has already been logged for this student today.
    Prevents duplicate entries for the same calendar day.
    """
    conn = get_connection()
    cursor = conn.cursor()
    cursor.execute(
        """
        SELECT COUNT(*) AS cnt FROM attendance_log
        WHERE student_id = ?
          AND DATE(timestamp) = DATE('now', 'localtime')
        """,
        (student_id,),
    )
    count = cursor.fetchone()["cnt"]
    conn.close()
    return count > 0


# ---------------------------------------------------------------------------
# Run standalone to initialise the DB
# ---------------------------------------------------------------------------
if __name__ == "__main__":
    init_db()
    print(f"[database] Database ready at: {DB_PATH}")
