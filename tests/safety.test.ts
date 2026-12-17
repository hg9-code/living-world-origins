import { describe, test, expect } from 'vitest';
import { validateAction } from '../src/safety';
import { makeObservation } from '../src/observation';
describe('non-lethal vegan boundary', ()=>{
  test('never accepts hunting or attacks',()=>{for(const kind of ['attack','hunt'] as const) expect(validateAction({kind}).allowed).toBe(false)});
  test('rejects animals and unknown food',()=>{expect(validateAction({kind:'consume'}, {material:'animal',entityClass:'fauna',wouldIntentionallyHarm:false}).allowed).toBe(false);expect(validateAction({kind:'consume'}).allowed).toBe(false)});
  test('accepts plant parts and retreat',()=>{expect(validateAction({kind:'consume'}, {material:'plant',entityClass:'flora',wouldIntentionallyHarm:false}).allowed).toBe(true);expect(validateAction({kind:'retreat'}).allowed).toBe(true)});
  test('rejects harmful target actions',()=>{expect(validateAction({kind:'move'}, {material:'unknown',entityClass:'fauna',wouldIntentionallyHarm:true}).allowed).toBe(false)});
  test('sensor DTO holds no global plant IDs and copies features',()=>{const feature=[.2,.3];const obs=makeObservation(1,.8,.4,[{bearingRadians:.5,relativeDistanceBand:1,colourFeatures:feature,movement:0}]);feature[0]=99;expect(obs.visual[0].colourFeatures[0]).toBe(.2);expect('speciesId' in obs.visual[0]).toBe(false)});
});
