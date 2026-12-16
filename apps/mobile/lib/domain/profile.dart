import 'fight.dart';

/// Player profile summary for the profile screen: public career numbers only.
class ProfileSummary {
  const ProfileSummary({
    required this.name,
    required this.wins,
    required this.losses,
    this.titles = 0,
    required this.history,
    required this.isChampion,
    required this.titleDefenses,
    required this.leagueRank,
  });

  final String name;
  final int wins;
  final int losses;

  /// Championships won (career.titles) — a public result.
  final int titles;
  final List<FightSummary> history;
  final bool isChampion;
  final int titleDefenses;
  final int leagueRank;
}

enum LeaderboardType { elo, wins, champions }

class LeaderboardEntry {
  const LeaderboardEntry({
    required this.position,
    required this.name,
    required this.score,
    this.isMe = false,
  });

  final int position;
  final String name;

  /// Public result number: rating points, wins or titles depending on type.
  final int score;
  final bool isMe;
}

class HallOfFameEntry {
  const HallOfFameEntry({
    required this.name,
    required this.season,
    required this.defenses,
  });

  final String name;
  final String season;
  final int defenses;
}
