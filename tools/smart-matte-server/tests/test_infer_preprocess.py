import numpy as np
from PIL import Image
from smart_matte_server.infer import preprocess_rgb


def test_preprocess_shape_and_dtype():
    img = Image.new("RGB", (720, 960), (12, 34, 56))
    arr = preprocess_rgb(img, size=(512, 512))
    assert arr.shape == (1, 3, 512, 512)
    assert arr.dtype == np.float32