/**
 * Format Configuration Domain Types and Functions
 * Format-agnostic configuration for cricket formats
 * ZERO I/O DEPENDENCIES
 */

/**
 * Format configuration interface
 * Defines format-specific rules for different cricket formats
 */
export interface FormatConfig {
  formatId: string;           // e.g., 't20', 'odi', 't10', 'test'
  formatName: string;         // Human readable name
  maxOvers: number | null;    // null for unlimited (Test cricket)
  maxBalls: number | null;    // Calculated from maxOvers, or null for unlimited
  maxWickets: number;         // Always 10 for current cricket rules
  ballsPerOver: number;       // Typically 6, but could be different for other formats
  ball_per_over: number;      // Alias for ballsPerOver for consistency
}

/**
 * Create a FormatConfig with derived values
 */
export function createFormatConfig(
  formatId: string,
  formatName: string,
  maxOvers: number | null,
  maxWickets: number = 10,
  ballsPerOver: number = 6
): FormatConfig {
  const maxBalls = maxOvers !== null ? maxOvers * ballsPerOver : null;

  return {
    formatId,
    formatName,
    maxOvers,
    maxBalls,
    maxWickets,
    ballsPerOver,
    ball_per_over: ballsPerOver,
  };
}

/**
 * Base T20 format configuration
 * 20 overs, 120 balls, 10 wickets
 */
export const T20_FORMAT: FormatConfig = createFormatConfig(
  't20',
  'Twenty20',
  20,
  10,
  6
);

/**
 * ODI/T50 format configuration
 * 50 overs, 300 balls, 10 wickets
 */
export const ODI_FORMAT: FormatConfig = createFormatConfig(
  'odi',
  'One Day International',
  50,
  10,
  6
);

/**
 * T50 format configuration
 * 50 overs (T50 is essentially ODI with local branding in many leagues)
 */
export const T50_FORMAT: FormatConfig = createFormatConfig(
  't50',
  'Fifty',
  50,
  10,
  6
);

/**
 * T10 format configuration
 * 10 overs, 60 balls, 10 wickets
 */
export const T10_FORMAT: FormatConfig = createFormatConfig(
  't10',
  'Ten',
  10,
  10,
  6
);

/**
 * Test cricket format configuration
 * No fixed over limit - unlimited overs until all 10 wickets fall or match declared
 * maxOvers and maxBalls are null for Test cricket
 */
export const TEST_FORMAT: FormatConfig = createFormatConfig(
  'test',
  'Test',
  null,  // No overs limit
  10,
  6
);

/**
 * Get format configuration by ID
 */
export function getFormatConfig(formatId: string): FormatConfig | null {
  switch (formatId.toLowerCase()) {
    case 't20':
    case 'twenty20':
      return T20_FORMAT;
    case 'odi':
    case 'oda':
    case 'one_day_international':
      return ODI_FORMAT;
    case 't50':
    case 'fifty':
      return T50_FORMAT;
    case 't10':
    case 'ten':
      return T10_FORMAT;
    case 'test':
      return TEST_FORMAT;
    default:
      return null;
  }
}

/**
 * Check if inning is complete based on format configuration
 */
export function isInningsCompleteByFormat(
  balls: number,
  wickets: number,
  formatConfig: FormatConfig
): boolean {
  // Wickets condition
  if (wickets >= formatConfig.maxWickets) {
    return true;
  }

  // Balls condition (null means unlimited - Test cricket)
  if (formatConfig.maxBalls !== null && balls >= formatConfig.maxBalls) {
    return true;
  }

  return false;
}

/**
 * Get overs completed from ball count
 */
export function getOversFromBalls(balls: number, ballsPerOver: number = 6): number {
  return Math.floor(balls / ballsPerOver);
}

/**
 * Get remaining overs/balls for a chasing team
 */
export function getBallsRemaining(
  ballsFaced: number,
  formatConfig: FormatConfig
): number | null {
  if (formatConfig.maxBalls === null) {
    return null; // Unlimited
  }
  return formatConfig.maxBalls - ballsFaced;
}