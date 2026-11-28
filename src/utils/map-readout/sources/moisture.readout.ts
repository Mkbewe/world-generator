import { formatPercent } from '../../format';
import { defineRasterReadout, type RasterReadoutInspection } from '../contracts';

function moistureItems(inspection: RasterReadoutInspection) {
  const value = inspection.value;
  if (value === undefined) {
    return undefined;
  }
  return [{ id: 'moisture', labelKey: 'readout.moisture' as const, value: formatPercent(value) }];
}

/** Base moisture as a percentage of its 0..1 range. */
export const moistureReadout = defineRasterReadout(
  'moisture',
  () => true,
  (_payload, inspection) => moistureItems(inspection)
);

/** Final Climate moisture, formatted like the baseline moisture layer. */
export const climateMoistureReadout = defineRasterReadout(
  'climate-moisture',
  () => true,
  (_payload, inspection) => moistureItems(inspection)
);
