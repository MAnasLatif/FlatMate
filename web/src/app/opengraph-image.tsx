import { ImageResponse } from 'next/og';

export const alt = 'FlatMate: every flatmate is a line, every shared cost a stop.';
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

/** The sharing image: the three lines over the product name. */
export default function OpengraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        background: '#0b2540',
        color: '#eaf1f8',
        padding: '72px 80px',
        fontFamily: 'sans-serif',
      }}
    >
      <div style={{ display: 'flex', fontSize: 40, fontWeight: 800, letterSpacing: -1 }}>
        FlatMate
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        {['#0a78ff', '#0bba80', '#9142e8'].map((color, index) => (
          <div key={color} style={{ display: 'flex', alignItems: 'center' }}>
            <div
              style={{ width: 120 + index * 140, height: 18, borderRadius: 9, background: color }}
            />
            <div
              style={{
                width: 40,
                height: 40,
                borderRadius: 20,
                border: '8px solid #eaf1f8',
                background: '#0b2540',
                marginLeft: -6,
              }}
            />
            <div
              style={{ flex: 1, height: 18, borderRadius: 9, background: color, marginLeft: -6 }}
            />
          </div>
        ))}
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ fontSize: 64, fontWeight: 800, letterSpacing: -2, lineHeight: 1.05 }}>
          Every flatmate is a line. Every shared cost, a stop.
        </div>
        <div style={{ fontSize: 28, color: '#adbdd0' }}>
          Split flat costs, see who owes whom, settle up. It never moves money.
        </div>
      </div>
    </div>,
    size,
  );
}
