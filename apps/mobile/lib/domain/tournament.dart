/// Monthly tournament (docs/vision.md §1.3, docs/tech-stack.md §2.5).
class Tournament {
  const Tournament({
    required this.id,
    required this.title,
    required this.fightNight,
    required this.registrationClosesAt,
    required this.status,
    required this.myRegistration,
    required this.participantsCount,
    required this.rounds,
    this.champion,
    this.myTactic,
    this.tacticLocked = false,
    this.isTitleFight = false,
  });

  final String id;
  final String title;

  /// Fight night date. Registration opens ~a month before and closes hard.
  final DateTime fightNight;
  final DateTime registrationClosesAt;

  final TournamentStatus status;
  final RegistrationState myRegistration;
  final int participantsCount;

  /// Bracket as received from the server, by rounds.
  final List<BracketRound> rounds;

  final String? champion;

  /// Tactic chosen by the player, if any. Once set, it is locked.
  final TournamentTactic? myTactic;
  final bool tacticLocked;

  /// True when the player defends the belt this season.
  final bool isTitleFight;
}

enum TournamentStatus {
  registrationOpen,
  locked,
  bracketGenerated,
  inProgress,
  finished,
}

enum RegistrationState { none, registered, missedWindow }

/// One round of the bracket as displayed while it fills in.
class BracketRound {
  const BracketRound({
    required this.number,
    required this.matches,
    this.done = false,
  });

  final int number; // 1-based
  final List<BracketMatch> matches;
  final bool done;
}

class BracketMatch {
  const BracketMatch({
    required this.fighterA,
    required this.fighterB,
    this.winner,
    this.isMyFight = false,
    this.isTitleFight = false,
    this.fightId,
    this.bye = false,
  });

  final String fighterA;
  final String? fighterB; // null while the bracket is not fully drawn

  final String? winner;
  final bool isMyFight;
  final bool isTitleFight;

  /// Id for GET /v1/fights/:id when the fight has been simulated.
  final String? fightId;
  final bool bye;
}

/// Tournament tactics — picked once (docs/vision.md §1.3).
enum TournamentTactic { balanced, aggressive, defensive, wrestling }
