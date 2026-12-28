import sharp from 'sharp';
import config from '../config';
import { IllustrationRequest, OpeningScene } from './imageProvider';

// Offline stand-in for imageProvider in mock mode (LLM_PROVIDER=mock): solid-colour placeholder
// scenes made locally, no network call - so tests and local runs exercise the real
// persist -> serve -> history path. Scenes listed in MOCK_IMAGE_FAIL_SCENES come back null,
// the same way a scene blocked by the real provider does.
const SCENE_COLOURS = ['#d98a5c', '#5fa3bf', '#a374a8'];

async function drawScene(index: number): Promise<string | null> {
  if (config.mockImageFailScenes.includes(index)) return null;
  const background = SCENE_COLOURS[index % SCENE_COLOURS.length];
  const webp = await sharp({ create: { width: 1024, height: 1024, channels: 3, background } })
    .webp({ quality: 75 })
    .toBuffer();
  return `data:image/webp;base64,${webp.toString('base64')}`;
}

export function drawOpening(page: string): OpeningScene {
  return { page, prompt: Promise.resolve('mock prompt'), image: drawScene(0) };
}

export async function illustratePages({ pages, opening, onScene }: IllustrationRequest): Promise<void> {
  await Promise.all(
    pages.map(async (_, index) => onScene(index, await (index === 0 && opening ? opening.image : drawScene(index))))
  );
}
