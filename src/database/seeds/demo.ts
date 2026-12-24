import '../../lib/load-env';
import { eq } from 'drizzle-orm';
import { closePool, withTransaction } from '../index';
import { matchCycles, matches, matchTeams, players, simulatorStates, teams, innings } from '../schema';
import { logger } from '../../lib/logger';

/**
 * Idempotent seed for the fixed public demonstration match (`public_id = 'demo'`).
 * Safe to re-run without duplicating rows. NEVER run against production unless intended.
 */
const DEMO_TEAMS = [
  { name: 'India XI', shortName: 'IND', teamType: 'demo', colorPrimary: '#0B5ED7', colorSecondary: '#FF9933' },
  { name: 'Australia XI', shortName: 'AUS', teamType: 'demo', colorPrimary: '#FFCD00', colorSecondary: '#00843D' },
] as const;

const DEMO_PLAYERS = {
  IND: [
    'Rohit Sharma', 'Shubman Gill', 'Virat Kohli', 'Suryakumar Yadav',
    'Hardik Pandya', 'KL Rahul', 'Ravindra Jadeja', 'Kuldeep Yadav',
    'Jasprit Bumrah', 'Mohammed Siraj', 'Arshdeep Singh',
  ],
  AUS: [
    'David Warner', 'Travis Head', 'Mitchell Marsh', 'Steve Smith',
    'Glenn Maxwell', 'Marcus Stoinis', 'Alex Carey', 'Pat Cummins',
    'Mitchell Starc', 'Adam Zampa', 'Josh Hazlewood',
  ],
} as const;

export async function seedDemoMatch(): Promise<void> {
  await withTransaction(async tx => {
    const teamIds: Record<string, string> = {};

    for (const t of DEMO_TEAMS) {
      const existing = await tx.select().from(teams).where(eq(teams.shortName, t.shortName)).limit(1);
      if (existing[0]) {
        teamIds[t.shortName] = existing[0].id;
      } else {
        const [inserted] = await tx.insert(teams).values(t).returning({ id: teams.id });
        teamIds[t.shortName] = inserted.id;
      }

      const roster = DEMO_PLAYERS[t.shortName];
      const existingPlayers = await tx
        .select({ id: players.id, fullName: players.fullName })
        .from(players)
        .where(eq(players.teamId, teamIds[t.shortName]));
      const names = new Set(existingPlayers.map(p => p.fullName));

      for (let i = 0; i < roster.length; i++) {
        const fullName = roster[i];
        if (!names.has(fullName)) {
          const playingRole =
            i < 4 ? 'batter' : i === 5 ? 'wicket_keeper' : i < 7 ? 'all_rounder' : 'bowler';
          await tx.insert(players).values({
            fullName,
            teamId: teamIds[t.shortName],
            playingRole,
            jerseyNumber: i + 1,
          });
        }
      }
    }

    const existingMatch = await tx
      .select()
      .from(matches)
      .where(eq(matches.publicId, 'demo'))
      .limit(1);

    if (existingMatch[0]) {
      logger.info({ matchId: existingMatch[0].id, publicId: 'demo' }, 'Demo match already seeded');
      return;
    }

    const [demoMatch] = await tx
      .insert(matches)
      .values({
        publicId: 'demo',
        matchName: 'Krikbuzz Live Demo T20 — IND vs AUS',
        matchFormat: 't20',
        source: 'simulator',
        matchStatus: 'scheduled',
        lastEventSequence: 0,
      })
      .returning({ id: matches.id });

    await tx.insert(matchTeams).values([
      { matchId: demoMatch.id, teamId: teamIds.IND, teamPosition: 1 },
      { matchId: demoMatch.id, teamId: teamIds.AUS, teamPosition: 2 },
    ]);

    const [cycle] = await tx
      .insert(matchCycles)
      .values({
        matchId: demoMatch.id,
        cycleNumber: 1,
        cycleStatus: 'scheduled',
      })
      .returning({ id: matchCycles.id });

    await tx
      .update(matches)
      .set({ currentCycleId: cycle.id })
      .where(eq(matches.id, demoMatch.id));

    await tx.insert(innings).values({
      matchId: demoMatch.id,
      cycleId: cycle.id,
      inningsNumber: 1,
      battingTeamId: teamIds.IND,
      bowlingTeamId: teamIds.AUS,
      inningsStatus: 'not_started',
    });

    await tx.insert(simulatorStates).values({
      matchId: demoMatch.id,
      desiredStatus: 'idle',
      ownershipGeneration: 0,
    });

    logger.info(
      { matchId: demoMatch.id, cycleId: cycle.id, publicId: 'demo' },
      'Seeded demo match cleanly'
    );
  });
}

if (require.main === module) {
  seedDemoMatch()
    .then(() => closePool())
    .catch(async err => {
      logger.error({ error: err instanceof Error ? err.message : String(err) }, 'Seed failed');
      await closePool();
      process.exit(1);
    });
}
