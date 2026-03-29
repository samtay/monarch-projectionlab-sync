"""Generate simple PNG icons for the extension."""
import struct
import zlib
import os

def create_png(size, pixels):
    """Create a PNG from a flat list of (r, g, b) tuples."""
    raw = b''
    for y in range(size):
        raw += b'\x00'  # filter type: None
        for x in range(size):
            raw += bytes(pixels[y * size + x])

    def chunk(ctype, data):
        c = ctype + data
        return struct.pack('>I', len(data)) + c + struct.pack('>I', zlib.crc32(c) & 0xffffffff)

    ihdr = struct.pack('>IIBBBBB', size, size, 8, 2, 0, 0, 0)
    return (
        b'\x89PNG\r\n\x1a\n' +
        chunk(b'IHDR', ihdr) +
        chunk(b'IDAT', zlib.compress(raw)) +
        chunk(b'IEND', b'')
    )

def make_icon(size):
    """Make an icon: indigo background with a white arrow."""
    BG = (102, 126, 234)   # #667eea indigo
    FG = (255, 255, 255)   # white
    ACC = (118, 75, 162)   # #764ba2 purple

    pixels = [BG] * (size * size)

    def set_pixel(x, y, color):
        if 0 <= x < size and 0 <= y < size:
            pixels[y * size + x] = color

    def fill_rect(x, y, w, h, color):
        for dy in range(h):
            for dx in range(w):
                set_pixel(x + dx, y + dy, color)

    if size == 16:
        # Simple arrow: →
        # Horizontal bar
        fill_rect(2, 7, 9, 2, FG)
        # Arrowhead
        for i in range(4):
            fill_rect(11 - i, 5 + i, 1, 1, FG)
            fill_rect(11 - i, 10 - i, 1, 1, FG)

    elif size == 48:
        # Larger arrow with M and P
        # Left "M" shape (simplified)
        fill_rect(4, 12, 3, 24, FG)
        fill_rect(4, 12, 8, 3, FG)
        fill_rect(12, 12, 3, 24, FG)
        fill_rect(19, 12, 8, 3, FG)
        fill_rect(19, 12, 3, 24, FG)

        # Arrow
        fill_rect(30, 22, 10, 4, FG)
        for i in range(6):
            fill_rect(40 - i, 18 + i, 2, 2, FG)
            fill_rect(40 - i, 28 - i, 2, 2, FG)

    elif size == 128:
        # Gradient-like background using two-tone blocks
        fill_rect(0, 0, 64, 128, BG)
        fill_rect(64, 0, 64, 128, ACC)

        # Arrow
        fill_rect(24, 58, 80, 12, FG)
        for i in range(20):
            fill_rect(90 - i, 44 + i, 4, 4, FG)
            fill_rect(90 - i, 80 - i, 4, 4, FG)

    return pixels

os.makedirs(os.path.dirname(__file__), exist_ok=True)

for size in [16, 48, 128]:
    pixels = make_icon(size)
    png_data = create_png(size, pixels)
    path = os.path.join(os.path.dirname(__file__), f'icon{size}.png')
    with open(path, 'wb') as f:
        f.write(png_data)
    print(f'Created {path} ({len(png_data)} bytes)')

print('Done!')
