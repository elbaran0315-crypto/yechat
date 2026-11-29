import { ImageResponse } from 'next/og';

// The app icon at any size: a white speech bubble with three dots on an indigo→violet
// gradient. Used by the favicon, the Apple touch icon and the PWA icons.
export function renderAppIcon(size: number) {
  const bubbleW = size * 0.56;
  const bubbleH = size * 0.4;
  const dot = size * 0.07;

  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: 'linear-gradient(135deg, #6366f1 0%, #a855f7 100%)',
        }}
      >
        <div style={{ position: 'relative', display: 'flex', width: bubbleW, height: bubbleH + size * 0.1 }}>
          <div
            style={{
              position: 'absolute',
              left: bubbleW * 0.16,
              top: bubbleH - size * 0.06,
              width: size * 0.14,
              height: size * 0.14,
              background: '#ffffff',
              transform: 'rotate(45deg)',
              display: 'flex',
            }}
          />
          <div
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              width: bubbleW,
              height: bubbleH,
              background: '#ffffff',
              borderRadius: size * 0.12,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: dot * 0.8,
            }}
          >
            {[0, 1, 2].map((index) => (
              <div key={index} style={{ width: dot, height: dot, borderRadius: dot, background: '#7c3aed', display: 'flex' }} />
            ))}
          </div>
        </div>
      </div>
    ),
    { width: size, height: size },
  );
}
