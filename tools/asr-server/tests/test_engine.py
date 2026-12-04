from asr_server.engine import health_payload


def test_health_payload_shape():
    payload = health_payload()
    assert payload["ok"] is True
    assert payload["device"] in ("cuda", "cpu")
    assert payload["model"] == "large-v3-turbo"
    assert payload["computeType"] in ("int8", "int8_float16")
    assert payload["version"] == "0.1.0"