from asr_server.transcribe import map_whisper_result


def test_map_whisper_result_words_and_segments():
    class W:
        def __init__(self, word, start, end):
            self.word, self.start, self.end = word, start, end

    class Seg:
        def __init__(self, text, start, end, words):
            self.text, self.start, self.end, self.words = text, start, end, words

    segments = [
        Seg("你好", 0.0, 0.5, [W("你", 0.0, 0.2), W("好", 0.2, 0.5)]),
    ]
    out = map_whisper_result(text="你好", language="zh", segments=segments)
    assert out["language"] == "zh"
    assert out["text"] == "你好"
    assert out["words"] == [
        {"text": "你", "start": 0.0, "end": 0.2},
        {"text": "好", "start": 0.2, "end": 0.5},
    ]
    assert out["segments"][0]["start"] == 0.0