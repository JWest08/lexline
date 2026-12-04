// camera.js — thin getUserMedia wrapper for the reading webcam.
// Browser-only. Never throws uncaught: start() rejects its promise AND
// sets .error to a human-readable message; callers can just read
// camera.available / camera.error after awaiting (or catching) start().

function messageFor(err) {
  const name = err && err.name;
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Camera access was denied. Allow the camera permission for this page and try again.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No camera was found on this device.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "The camera is already in use by another application.";
  }
  if (name === "OverconstrainedError" || name === "ConstraintNotSatisfiedError") {
    return "The camera does not support the requested resolution.";
  }
  return (err && err.message) || "Could not access the camera.";
}

// createCamera() -> { start(videoEl):Promise<void>, stop():void, available, error }
export function createCamera() {
  let stream = null;
  let available = false;
  let error = null;

  async function start(videoEl) {
    error = null;

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      error = "This browser does not support camera access.";
      return Promise.reject(new Error(error));
    }

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        video: { width: 640, height: 480 },
        audio: false,
      });
    } catch (err) {
      stream = null;
      available = false;
      error = messageFor(err);
      return Promise.reject(new Error(error));
    }

    try {
      videoEl.srcObject = stream;
      await videoEl.play();
    } catch (err) {
      for (const track of stream.getTracks()) track.stop();
      stream = null;
      available = false;
      error = messageFor(err) || "Could not start video playback.";
      return Promise.reject(new Error(error));
    }

    available = true;
    error = null;
  }

  function stop() {
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
    }
    stream = null;
    available = false;
  }

  return {
    start,
    stop,
    get available() {
      return available;
    },
    get error() {
      return error;
    },
  };
}
