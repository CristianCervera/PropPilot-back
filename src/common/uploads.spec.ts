import { detectImageType, isAllowedImageUrl } from './uploads.js';

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0]);
const JPG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]);
const GIF = Buffer.from('GIF89a....', 'latin1');
const WEBP = Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1');

describe('detectImageType', () => {
  it('recognises the supported formats by their magic bytes', () => {
    expect(detectImageType(PNG)?.ext).toBe('.png');
    expect(detectImageType(JPG)?.ext).toBe('.jpg');
    expect(detectImageType(GIF)?.ext).toBe('.gif');
    expect(detectImageType(WEBP)?.ext).toBe('.webp');
  });

  it('rejects anything else, whatever it claims to be', () => {
    expect(detectImageType(Buffer.from('<html><script>alert(1)</script>'))).toBeNull();
    expect(detectImageType(Buffer.from('<svg onload="alert(1)"/>'))).toBeNull();
    expect(detectImageType(Buffer.alloc(0))).toBeNull();
  });
});

describe('isAllowedImageUrl', () => {
  it('accepts our own uploads and remote https images', () => {
    expect(isAllowedImageUrl('/uploads/0b6c3f5e-7d8a-4b1c-9e2f-123456789abc.png')).toBe(true);
    expect(isAllowedImageUrl('https://images.unsplash.com/photo-1?w=1400')).toBe(true);
  });

  it('rejects other schemes, paths and names', () => {
    for (const url of [
      'http://example.com/a.png',
      'javascript:alert(1)',
      '/uploads/../.env',
      '/uploads/evil.html',
      '/etc/passwd',
    ]) {
      expect(isAllowedImageUrl(url)).toBe(false);
    }
  });
});
