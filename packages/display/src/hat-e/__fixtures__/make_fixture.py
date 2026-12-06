# Card 0.6: bytes of the official Waveshare getbuffer() for known images. No GPIO, no SPI.
import sys, types, hashlib, json, os
LIB = os.path.expanduser("~/e-Paper/RaspberryPi_JetsonNano/python/lib")
sys.path.insert(0, LIB)
import waveshare_epd
sys.modules["waveshare_epd.epdconfig"] = types.ModuleType("waveshare_epd.epdconfig")  # stub: do not claim pins
from waveshare_epd import epd7in3e
import PIL
from PIL import Image
OUT = os.path.expanduser("~/magicdashboard-fixture")
W, H = 800, 480
COLORS = [(0,0,0), (255,255,255), (255,255,0), (255,0,0), (0,0,255), (0,255,0)]  # black white yellow red blue green
fake = types.SimpleNamespace(width=W, height=H)
def save(name, img):
    img.save(os.path.join(OUT, name + ".png"))
    buf = bytes(epd7in3e.EPD.getbuffer(fake, img))
    open(os.path.join(OUT, name + ".bin"), "wb").write(buf)
    return {"bytes": len(buf), "sha256": hashlib.sha256(buf).hexdigest(), "first16": buf[:16].hex()}
pix = Image.new("RGB", (W, H))
pix.putdata([COLORS[(x + y) % 6] for y in range(H) for x in range(W)])
grad = Image.new("RGB", (W, H))
grad.putdata([(x * 255 // (W - 1), y * 255 // (H - 1), 128) for y in range(H) for x in range(W)])
meta = {"pillow": PIL.__version__, "python": sys.version.split()[0],
        "driver_sha256": hashlib.sha256(open(epd7in3e.__file__, "rb").read()).hexdigest(),
        "pixels": save("pixels", pix), "gradient": save("gradient", grad)}
json.dump(meta, open(os.path.join(OUT, "fixture.json"), "w"), indent=2)
print(json.dumps(meta, indent=2))
