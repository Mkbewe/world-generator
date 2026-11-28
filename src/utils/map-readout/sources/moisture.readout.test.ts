import { climateMoistureReadout, moistureReadout } from './moisture.readout';
import type { RasterReadoutInspection, ReadoutContext } from '../contracts';

const context: ReadoutContext = { info: {}, options: {} };

function inspection(value?: number, layerId = 'moisture'): RasterReadoutInspection {
  return {
    kind: 'raster',
    layerId,
    labelKey: layerId === 'moisture' ? 'layers.moisture' : 'layers.climateMoisture',
    value,
  };
}

describe('moistureReadout', () => {
  it('shows the moisture value as a percentage', () => {
    expect(moistureReadout.read(inspection(0.42), context)).toEqual([
      { id: 'moisture', labelKey: 'readout.moisture', value: '42%' },
    ]);
  });

  it('leaves an unavailable sample to the default item', () => {
    expect(moistureReadout.read(inspection(), context)).toBeUndefined();
  });
});

describe('climateMoistureReadout', () => {
  it('shows the final climate moisture as a percentage', () => {
    expect(climateMoistureReadout.read(inspection(0.42, 'climate-moisture'), context)).toEqual([
      { id: 'moisture', labelKey: 'readout.moisture', value: '42%' },
    ]);
  });

  it('leaves an unavailable sample to the default item', () => {
    expect(climateMoistureReadout.read(inspection(undefined, 'climate-moisture'), context)).toBe(
      undefined
    );
  });
});
