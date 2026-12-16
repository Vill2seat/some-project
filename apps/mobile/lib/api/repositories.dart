import '../domain/character.dart';
import '../domain/fight.dart';
import '../domain/gym.dart';
import '../domain/notification.dart';
import '../domain/profile.dart';
import '../domain/sparring.dart';
import '../domain/tournament.dart';
import '../domain/training.dart';
import 'fight_feed/fight_feed_data_source.dart';

/// Repository contracts mirror docs/tech-stack.md §2.4 one-to-one.
/// The real dio/retrofit client (next integration step) will implement
/// exactly these interfaces; the UI layer never changes.

/// GET /v1/me, POST /v1/players, POST /v1/auth/*.
abstract class CharacterRepository {
  /// Null when the player has not created a fighter yet.
  Future<FighterProfile?> getMe();
  Future<FighterProfile> createFighter(CreateFighterRequest request);
}

/// GET /v1/trainings, POST /v1/daily-action.
abstract class TrainingRepository {
  Future<List<TrainingProgram>> getTrainings();
  Future<TrainingResult> submitTraining(
    String trainingId,
    TrainingPlace place,
  );
}

/// POST /v1/daily-action/sparring.
abstract class SparringRepository {
  Future<List<SparringPartner>> getPartners();
  Future<SparringResult> submitSparring(String partnerId);
}

/// Gym endpoints (MVP): POST /v1/gyms, POST /v1/gyms/:id/join, ...
abstract class GymRepository {
  Future<Gym?> getMyGym();
  Future<Gym> createGym(String name, GymSpecialization spec);
  Future<Gym> joinByInvite(String inviteCode);
  Future<void> leaveGym();
  Future<List<GymLeaderboardEntry>> getLeaderboard();
}

/// GET /v1/tournaments/current, POST /v1/tournaments/:id/register.
abstract class TournamentRepository {
  Future<Tournament> getCurrent();
  Future<Tournament> register();
  Future<Tournament> setTactic(TournamentTactic tactic);
}

/// GET /v1/fights/:id, GET /v1/fights/:id/stream.
abstract class FightRepository {
  Future<FightDetails> getFight(String id);

  /// Builds a feed for the fight. During a live broadcast the server paces
  /// the same log out over WSS; otherwise the client replays it locally.
  FightFeedDataSource createFeed(FightDetails details);
}

/// GET /v1/leaderboards and profile aggregates.
abstract class LeaderboardRepository {
  Future<List<LeaderboardEntry>> getLeaderboard(LeaderboardType type);
  Future<List<HallOfFameEntry>> getHallOfFame();
  Future<ProfileSummary> getProfileSummary();
}

/// GET /v1/notifications, POST /v1/notifications/read. Functional list
/// only — no badges, streaks or pull-to-return mechanics (§1.2).
abstract class NotificationsRepository {
  Future<List<PlayerNotification>> getNotifications();
  Future<void> markAllRead();
}
