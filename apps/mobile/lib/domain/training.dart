import '../api/api_config.dart';
import 'character_condition.dart';

/// Training tree node — one program from GET /v1/trainings.
///
/// The real backend identifies a program by numeric [serverId] and sends its
/// localized name; the mock uses string ids resolved on the client. Both fit
/// into [displayName] at render time.
class TrainingProgram {
  const TrainingProgram({
    required this.id,
    required this.category,
    this.gymOnly = false,
    this.requires = const [],
    this.serverId,
    this.serverNameRu,
    this.serverNameEn,
    this.serverIntensity,
  });

  /// Mock catalog id (string), e.g. 'boxingBasics'.
  final String id;

  /// Numeric id from GET /v1/trainings (POST /v1/daily-action wants it).
  final int? serverId;

  /// Backend category: striking | grappling | wrestling | physical.
  /// The mock additionally uses [TrainingCategory.mental].
  final TrainingCategory category;

  /// Some mock programs require the gym (partners, equipment). The real
  /// backend allows every training both at home and in the gym.
  final bool gymOnly;

  /// Programs that should come first — the "tree" edges (mock only).
  final List<String> requires;

  /// Localized name as provided by the real backend. When present, the UI
  /// shows it instead of the client-side catalog wording.
  final String? serverNameRu;
  final String? serverNameEn;
  final String? serverIntensity;

  /// Server-provided name for the current locale, if any.
  String? get serverName =>
      apiLocale == 'ru' ? serverNameRu : serverNameEn;
}

/// Locale of the current UI session; see api_config.dart [apiLocale].

enum TrainingCategory { striking, grappling, wrestling, physical, mental }

/// Training places. The player chooses every session (docs/vision.md §1.3).
enum TrainingPlace {
  home,
  gym;

  static TrainingPlace fromServer(String value) =>
      value == 'gym' ? TrainingPlace.gym : TrainingPlace.home;
}

/// Response of POST /v1/daily-action.
///
/// Only qualitative feedback: the coach's word and the new condition.
/// The 60-second technical cooldown (anti-scripting, docs/tech-stack.md §2.7)
/// is communicated by the server as 429 + retry_after — see [ApiException].
class TrainingResult {
  const TrainingResult({
    required this.coachNote,
    required this.condition,
    this.cooldownSeconds = 0,
    this.injuryDays,
    this.injuryNote,
  });

  final String coachNote;
  final FighterCondition condition;

  /// Technical cooldown after this action, in seconds (mock server fills
  /// this; the real backend communicates it through 429 + retry_after).
  final int cooldownSeconds;

  /// Non-null when the session caused an injury (server decides).
  final int? injuryDays;
  final String? injuryNote;
}
