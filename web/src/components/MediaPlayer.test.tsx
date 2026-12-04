import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import MediaPlayer from './MediaPlayer';

// Rendered as static markup so the element wiring can be pinned without a DOM:
// the attributes below are what make playback stream (preload, inline on iOS)
// and what the preview relies on when it remounts the player.

const labels = { failed: 'cannot play', download: 'Download' };

describe('MediaPlayer', () => {
  it('renders a video element that streams metadata and plays inline', () => {
    const html = renderToStaticMarkup(
      <MediaPlayer kind="video" src="/api/v1/files/demo/clip.mp4?v=0" scope="file:demo/clip.mp4" labels={labels} />,
    );
    expect(html).toContain('<video');
    expect(html).toContain('controls');
    expect(html).toContain('preload="metadata"');
    expect(html).toContain('playsInline');
    expect(html).toContain('src="/api/v1/files/demo/clip.mp4?v=0"');
  });

  it('renders an audio element for audio kinds', () => {
    const html = renderToStaticMarkup(
      <MediaPlayer kind="audio" src="/api/v1/files/demo/voice.mp3?v=0" scope="file:demo/voice.mp3" labels={labels} className="w-full" />,
    );
    expect(html).toContain('<audio');
    expect(html).not.toContain('<video');
    expect(html).toContain('class="w-full"');
  });
});
