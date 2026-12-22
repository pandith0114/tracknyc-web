import { describe, expect, it } from 'vitest';
import { trainOrientation } from './layers';

describe('trainOrientation', () => {
  it('stands the model upright (roll 90) and maps compass bearing to yaw', () => {
    expect(trainOrientation(90)).toEqual([0, 0, 90]); // east: model +X already points east
    expect(trainOrientation(0)).toEqual([0, 90, 90]); // north
    expect(trainOrientation(180)).toEqual([0, -90, 90]); // south
  });
});
