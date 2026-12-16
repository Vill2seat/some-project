/// Gym (docs/vision.md §1.4, MVP base version).
class Gym {
  const Gym({
    required this.id,
    required this.name,
    required this.specialization,
    required this.members,
    required this.activity,
    required this.bonusLevel,
    required this.inviteCode,
    required this.amCaptain,
  });

  final String id;
  final String name;
  final GymSpecialization specialization;
  final List<GymMember> members;

  /// Qualitative activity description — the server maps activity_ratio
  /// to wording; the client shows no percentages.
  final GymActivity activity;

  /// Qualitative bonus status (best / partial / none).
  final GymBonusLevel bonusLevel;

  final String inviteCode;
  final bool amCaptain;
}

enum GymSpecialization { boxing, wrestling, grappling, conditioning }

enum GymActivity { high, medium, low }

enum GymBonusLevel { best, partial, none }

class GymMember {
  const GymMember({
    required this.id,
    required this.name,
    required this.isCaptain,
    required this.trainedToday,
    this.recordLine,
  });

  final String id;
  final String name;
  final bool isCaptain;

  /// Did the member train today (drives the gym bonus).
  final bool trainedToday;

  final String? recordLine;
}

class GymLeaderboardEntry {
  const GymLeaderboardEntry({
    required this.position,
    required this.name,
    required this.specialization,
    required this.memberCount,
    this.isMine = false,
  });

  final int position;
  final String name;
  final GymSpecialization specialization;
  final int memberCount;
  final bool isMine;
}
