import { Config } from '@remotion/cli/config';

// Matches the original: 684 x 512, H.264, no audio.
Config.setVideoImageFormat('png');
Config.setCodec('h264');
Config.setCrf(16);
Config.setPixelFormat('yuv420p');
Config.setMuted(true);
Config.setColorSpace('bt709');

// Offline machines: point REMOTION_BROWSER at an installed Chrome / headless shell.
if (process.env.REMOTION_BROWSER) {
  Config.setBrowserExecutable(process.env.REMOTION_BROWSER);
}
