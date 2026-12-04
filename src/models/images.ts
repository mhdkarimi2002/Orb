export const imageAssets = {
  'weather-station': { label: 'Weather station', alt: 'Illustration of a weather station mast' },
  'instrument-display': { label: 'Instrument display', alt: 'Illustration of an instrument screen displaying a line graph' },
};
export type ImageAssetId = keyof typeof imageAssets;

export function isImageAsset(value: string): value is ImageAssetId {
  return Object.hasOwn(imageAssets, value);
}
