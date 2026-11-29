import socket
import threading
import time

import httpx
import pytest
import uvicorn

from backend.main import create_app


@pytest.fixture(autouse=True)
def authored_patient_by_default(monkeypatch):
    """Tests that build their own app get the authored patient unless they choose a provider themselves,
    so the suite never depends on a local model (Ollama) or a .env setting being present."""
    monkeypatch.setenv("PATIENT_DIALOGUE_PROVIDER", "authored")


@pytest.fixture(scope="session")
def client():
    """Exercise the app over HTTP on an ephemeral loopback port."""
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        listener.listen()
        port = listener.getsockname()[1]
        with pytest.MonkeyPatch.context() as environment:
            environment.setenv("AVELIOS_CORS_ORIGINS", "http://localhost:5173")
            # The suite checks authored replies. tests/test_improvise.py covers the persona model with a fake one.
            environment.setenv("PATIENT_DIALOGUE_PROVIDER", "authored")
            for name in ("PATIENT_LLM_BASE_URL", "PATIENT_LLM_MODEL"):
                environment.delenv(name, raising=False)
            app = create_app()
        config = uvicorn.Config(app, log_level="warning", access_log=False)
        server = uvicorn.Server(config)
        worker = threading.Thread(target=server.run, kwargs={"sockets": [listener]}, daemon=True)
        worker.start()
        try:
            deadline = time.monotonic() + 5
            while not server.started and worker.is_alive() and time.monotonic() < deadline:
                time.sleep(.01)
            assert server.started, "Live test server did not start"
            with httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=5) as client:
                yield client
        finally:
            server.should_exit = True
            worker.join(timeout=5)
        assert not worker.is_alive(), "Live test server did not stop"
