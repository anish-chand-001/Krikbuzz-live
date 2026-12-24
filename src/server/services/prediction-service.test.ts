import { describe, it, expect } from 'vitest';
import { runsToBucket, scorePrediction, submitPredictionSchema } from './prediction-service';

describe('Phase 4 — Free-to-play prediction rules', () => {
  it('maps over runs to canonical buckets accurately', () => {
    expect(runsToBucket(0)).toBe('0-5');
    expect(runsToBucket(5)).toBe('0-5');
    expect(runsToBucket(6)).toBe('6-10');
    expect(runsToBucket(10)).toBe('6-10');
    expect(runsToBucket(11)).toBe('11+');
    expect(runsToBucket(36)).toBe('11+');
  });

  it('scores exact (10), adjacent (3), and miss (0) deterministically', () => {
    expect(scorePrediction('0-5', '0-5')).toEqual({ awardedPoints: 10, resultType: 'exact' });
    expect(scorePrediction('6-10', '6-10')).toEqual({ awardedPoints: 10, resultType: 'exact' });
    expect(scorePrediction('0-5', '6-10')).toEqual({ awardedPoints: 3, resultType: 'adjacent' });
    expect(scorePrediction('11+', '6-10')).toEqual({ awardedPoints: 3, resultType: 'adjacent' });
    expect(scorePrediction('0-5', '11+')).toEqual({ awardedPoints: 0, resultType: 'miss' });
    expect(scorePrediction('11+', '0-5')).toEqual({ awardedPoints: 0, resultType: 'miss' });
  });

  it('validates prediction payloads strictly', () => {
    expect(submitPredictionSchema.safeParse({ innings: 1, over: 5, bucket: '6-10' }).success).toBe(true);
    expect(submitPredictionSchema.safeParse({ innings: 1, over: 0, bucket: '0-5' }).success).toBe(false);
    expect(submitPredictionSchema.safeParse({ innings: 1, over: 2, bucket: '100+' }).success).toBe(false);
    expect(submitPredictionSchema.safeParse({ innings: 1, over: 2, bucket: '0-5', userId: 'spoof' }).success).toBe(false);
  });
});
