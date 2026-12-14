"""Re-encode the base colour PNG inside a figure GLB with a 256 colour palette.

python -I shrink.py in.glb out.glb meshy-source.glb

Meshy stores an AI-content label (XMP) in its texture and its terms ask that it stays, so it is copied across.
"""
import io
import json
import struct
import sys

from PIL import Image, PngImagePlugin


def ai_label(path):
    data = open(path, "rb").read()
    start = data.find(b"<x:xmpmeta")
    end = data.find(b"</x:xmpmeta>", start)
    if start < 0 or end < 0 or b"meshy:AIGenerated" not in data[start:end]:
        raise SystemExit(f"no Meshy AI label in {path}")
    return data[start:end + 12].decode("utf-8")

source, target = sys.argv[1], sys.argv[2]
label = ai_label(sys.argv[3])
content_id = label.split('meshy:ContentID="')[1].split('"')[0]
blob = open(source, "rb").read()
json_length = struct.unpack_from("<I", blob, 12)[0]
doc = json.loads(blob[20:20 + json_length])
binary = blob[28 + json_length:]
image_view = doc["images"][0]["bufferView"]

views = []
for index, view in enumerate(doc["bufferViews"]):
    start = view.get("byteOffset", 0)
    data = binary[start:start + view["byteLength"]]
    if index == image_view:
        picture = Image.open(io.BytesIO(data)).convert("RGB")
        palette = picture.quantize(colors=256, method=Image.Quantize.MEDIANCUT, dither=Image.Dither.NONE)
        out = io.BytesIO()
        info = PngImagePlugin.PngInfo()
        info.add_itxt("XML:com.adobe.xmp", label)
        palette.save(out, "PNG", optimize=True, pnginfo=info)
        data = out.getvalue()
    views.append(data)

body = bytearray()
for view, data in zip(doc["bufferViews"], views):
    while len(body) % 4:
        body.append(0)
    view["byteOffset"] = len(body)
    view["byteLength"] = len(data)
    body.extend(data)
while len(body) % 4:
    body.append(0)
doc["buffers"][0]["byteLength"] = len(body)
doc["asset"]["copyright"] = f"AI-generated with Meshy (content id {content_id}). CC0-1.0."
text = json.dumps(doc, separators=(",", ":")).encode()
text += b" " * (-len(text) % 4)
header = struct.pack("<III", 0x46546C67, 2, 12 + 8 + len(text) + 8 + len(body))
with open(target, "wb") as handle:
    handle.write(header + struct.pack("<II", len(text), 0x4E4F534A) + text + struct.pack("<II", len(body), 0x004E4942) + bytes(body))
print(f"SHRINK {target}: {len(blob) // 1024} -> {(28 + len(text) + len(body)) // 1024} kB")
