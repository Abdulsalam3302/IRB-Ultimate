"""Decode synthetic decision QR codes after running verify-document-generation.ts."""
import io
from pathlib import Path
import subprocess
import sys
import zipfile

from PIL import Image
import zxingcpp


def verify(directory, status):
    path = ("/auth?next=%2Fapplication%2F1" if status.endswith("rejected")
            else "/verify/IRB-TEST-2026-001")
    expected = {"https://synthetic.example.invalid" + path}
    with zipfile.ZipFile(directory / (status + ".docx")) as archive:
        docx = {
            code.text for name in archive.namelist()
            if name.startswith("word/media/") and name.endswith(".png")
            for code in zxingcpp.read_barcodes(Image.open(io.BytesIO(archive.read(name))))
        }
    png = subprocess.check_output([
        "pdftoppm", "-png", "-r", "180", "-singlefile", str(directory / (status + ".pdf"))
    ], timeout=30)
    pdf = {code.text for code in zxingcpp.read_barcodes(Image.open(io.BytesIO(png)))}
    if docx != expected or pdf != expected:
        raise SystemExit(f"Missing or incorrect QR code for {status}")
    print(f"{status} QR passed in both PDF and DOCX")


if __name__ == "__main__":
    for state in ("certificate", "retracted", "rejected", "permanently_rejected"):
        verify(Path(sys.argv[1]).resolve(strict=True), state)
