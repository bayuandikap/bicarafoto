"""Face detection with OpenCV YuNet and preprocessing for Wav2Lip."""
import cv2
import numpy as np

MAX_HEIGHT = 720
MAX_WIDTH = 1280
SCORE_THRESHOLD = 0.6
NMS_THRESHOLD = 0.3
TOP_K = 5000
BOTTOM_PAD = 10  # Wav2Lip pads the lower face box by 10 pixels

FACE_NOT_FOUND_MESSAGE = (
    "Wajah tidak terdeteksi di foto. Gunakan foto wajah yang jelas, "
    "menghadap kamera, dan tidak tertutup."
)


class FaceNotFoundError(Exception):
    """No usable face was found in the source photo."""


def detect_face(photo_path, yunet_path):
    """Return (base_frame, (x1, y1, x2, y2)) for the largest face in the photo."""
    frame = cv2.imread(photo_path)
    if frame is None:
        raise ValueError("Foto tidak dapat dibaca.")

    h, w = frame.shape[:2]
    scale = min(1.0, MAX_HEIGHT / h, MAX_WIDTH / w)
    new_w = int(w * scale)
    new_h = int(h * scale)
    new_w -= new_w % 2
    new_h -= new_h % 2
    if new_w < 2 or new_h < 2:
        raise FaceNotFoundError(FACE_NOT_FOUND_MESSAGE)
    if (new_w, new_h) != (w, h):
        frame = cv2.resize(frame, (new_w, new_h), interpolation=cv2.INTER_AREA)

    height, width = frame.shape[:2]
    detector = cv2.FaceDetectorYN.create(
        yunet_path, "", (width, height), SCORE_THRESHOLD, NMS_THRESHOLD, TOP_K
    )
    detector.setInputSize((width, height))
    _, faces = detector.detect(frame)
    if faces is None or len(faces) == 0:
        raise FaceNotFoundError(FACE_NOT_FOUND_MESSAGE)

    # Each row is [x, y, w, h, landmarks..., score]; the largest box wins.
    boxes = faces[:, :4]
    best = int(np.argmax(boxes[:, 2] * boxes[:, 3]))
    x, y, box_w, box_h = boxes[best]
    x1 = max(0, int(x))
    y1 = max(0, int(y))
    x2 = min(width, int(x + box_w))
    y2 = min(height, int(y + box_h) + BOTTOM_PAD)
    if x2 <= x1 or y2 <= y1:
        raise FaceNotFoundError(FACE_NOT_FOUND_MESSAGE)
    return frame, (x1, y1, x2, y2)
