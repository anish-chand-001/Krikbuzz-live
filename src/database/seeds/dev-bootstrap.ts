import '../../lib/load-env';
import { eq } from 'drizzle-orm';
import { closePool, withTransaction } from '../index';
import {
  innings,
  matchCycles,
  matchTeams,
  matches,
  players,
  simulatorStates,
  teams,
  userRoles,
  users,
} from '../schema';
import { hashPassword } from '../../server/services/auth-service';
import { controlMatchSimulationTransaction } from '../../server/services/simulator-control-service';
import { logger } from '../../lib/logger';

/**
 * Idempotent DEVELOPMENT-ONLY bootstrap for local Krikbuzz Live testing & browser E2E.
 *
 * STRICT SAFETY GUARD:
 *   - Refuses to run unless `ALLOW_DEV_DB_TESTS=true`.
 *   - Refuses to run if `DATABASE_URL` references production (`eu-central-1` / `tmew`).
 *   - NEVER run against production Supabase.
 *
 * Provisions:
 *   - admin@demo.krikbuzz.local  / KrikbuzzAdmin@2026! (role: admin)
 *   - fan1@demo.krikbuzz.local   / KrikbuzzFan1@2026!  (role: fan)
 *   - fan2@demo.krikbuzz.local   / KrikbuzzFan2@2026!  (role: fan)
 *   - 2 teams (India XI, Australia XI) + 22 players
 *   - 1 upcoming simulated match (`upcoming-t20`)
 *   - 1 live simulated match (`demo`) activated via `controlMatchSimulationTransaction`
 */
const DEMO_ACCOUNTS = [
  { name: 'Demo Admin', email: 'admin@demo.krikbuzz.local', password: 'KrikbuzzAdmin@2026!', role: 'admin' as const },
  { name: 'Fan One', email: 'fan1@demo.krikbuzz.local', password: 'KrikbuzzFan1@2026!', role: 'fan' as const },
  { name: 'Fan Two', email: 'fan2@demo.krikbuzz.local', password: 'KrikbuzzFan2@2026!', role: 'fan' as const },
];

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

function assertSafeDevDatabase(): void {
  if (process.env.ALLOW_DEV_DB_TESTS !== 'true') {
    throw new Error('SAFETY STOP: Set ALLOW_DEV_DB_TESTS=true to run dev bootstrap');
  }
  const url = process.env.DATABASE_URL ?? '';
  if (!url || url.includes('eu-central-1') || url.includes('tmew')) {
    throw new Error('SAFETY STOP: DATABASE_URL appears to target production — aborting');
  }
}

export async function runDevBootstrap(): Promise<void> {
  assertSafeDevDatabase();

  await withTransaction(async tx => {
    // 1. Accounts (Argon2id hashed, idempotent)
    let adminUserId = '';
    for (const acc of DEMO_ACCOUNTS) {
      const normalizedEmail = acc.email.toLowerCase();
      const [existing] = await tx
        .select({ id: users.id })
        .from(users)
        .where(eq(users.normalizedEmail, normalizedEmail))
        .limit(1);

      let userId: string;
      if (existing) {
        userId = existing.id;
      } else {
        const passwordHash = await hashPassword(acc.password);
        const [inserted] = await tx
          .insert(users)
          .values({
            name: acc.name,
            email: acc.email,
            normalizedEmail,
            passwordHash,
            accountStatus: 'active',
          })
          .returning({ id: users.id });
        userId = inserted.id;
      }

      await tx
        .insert(userRoles)
        .values({ userId, role: acc.role })
        .onConflictDoNothing();

      if (acc.role === 'admin') adminUserId = userId;
    }

    // 2. Teams & 22 players
    const teamIds: Record<string, string> = {};
    for (const t of DEMO_TEAMS) {
      const [existingTeam] = await tx
        .select({ id: teams.id })
        .from(teams)
        .where(eq(teams.shortName, t.shortName))
        .limit(1);
      teamIds[t.shortName] = existingTeam
        ? existingTeam.id
        : (await tx.insert(teams).values(t).returning({ id: teams.id }))[0].id;

      const existingPlayers = await tx
        .select({ fullName: players.fullName })
        .from(players)
        .where(eq(players.teamId, teamIds[t.shortName]));
      const existingNames = new Set(existingPlayers.map(p => p.fullName));
      const roster = DEMO_PLAYERS[t.shortName];

      for (let i = 0; i < roster.length; i++) {
        if (!existingNames.has(roster[i])) {
          const playingRole =
            i < 4 ? 'batter' : i === 5 ? 'wicket_keeper' : i < 7 ? 'all_rounder' : 'bowler';
          await tx.insert(players).values({
            fullName: roster[i],
            teamId: teamIds[t.shortName],
            playingRole,
            jerseyNumber: i + 1,
          });
        }
      }
    }

    // 3. Helper to ensure a simulated match exists idempotently
    const ensureMatch = async (publicId: string, matchName: string, scheduledStartAt?: Date) => {
      const [found] = await tx
        .select({ id: matches.id })
        .from(matches)
        .where(eq(matches.publicId, publicId))
        .limit(1);
      if (found) return found.id;

      const [m] = await tx
        .insert(matches)
        .values({
          publicId,
          matchName,
          matchFormat: 't20',
          source: 'simulator',
          matchStatus: 'scheduled',
          scheduledStartAt: scheduledStartAt ?? null,
          lastEventSequence: 0,
        })
        .returning({ id: matches.id });

      await tx.insert(matchTeams).values([
        { matchId: m.id, teamId: teamIds.IND, teamPosition: 1 },
        { matchId: m.id, teamId: teamIds.AUS, teamPosition: 2 },
      ]);

      const [cycle] = await tx
        .insert(matchCycles)
        .values({ matchId: m.id, cycleNumber: 1, cycleStatus: 'scheduled' })
        .returning({ id: matchCycles.id });

      await tx.update(matches).set({ currentCycleId: cycle.id }).where(eq(matches.id, m.id));

      await tx.insert(innings).values({
        matchId: m.id,
        cycleId: cycle.id,
        inningsNumber: 1,
        battingTeamId: teamIds.IND,
        bowlingTeamId: teamIds.AUS,
        inningsStatus: 'not_started',
      });

      await tx.insert(simulatorStates).values({
        matchId: m.id,
        desiredStatus: 'idle',
        ownershipGeneration: 0,
      });

      return m.id;
    };

    // Upcoming simulated match (scheduled 2 hours from now)
    await ensureMatch(
      'upcoming-t20',
      'Upcoming Demo T20 — IND vs AUS',
      new Date(Date.now() + 2 * 60 * 60 * 1000)
    );

    // Live simulated match (`demo`) activated through the authoritative simulator control service
    await ensureMatch('demo', 'Krikbuzz Live Demo T20 — IND vs AUS');
    await controlMatchSimulationTransaction(tx, {
      matchIdentifier: 'demo',
      action: 'start',
      adminUserId,
      intervalMs: 3000,
      seed: 42,
    });

    logger.info('Development demo environment bootstrapped idempotently');
  });
}

if (require.main === module) {
  runDevBootstrap()
    .then(() => closePool())
    .catch(async err => {
      logger.error({ error: err instanceof Error ? err.message : String(err) }, 'Dev bootstrap failed');
      await closePool();
      process.exit(1);
    });
}
