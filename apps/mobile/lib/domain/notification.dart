/// In-app notification (functional only — no retention mechanics,
/// docs/vision.md §1.2). The client lists what the server sent and can
/// mark everything read; nothing else.
class PlayerNotification {
  const PlayerNotification({
    required this.id,
    required this.type,
    required this.payload,
    required this.read,
    required this.createdAt,
  });

  final String id;

  /// Server type key, e.g. 'fight_result', 'tournament_open'.
  final String type;

  /// Free-form server payload; rendered qualitatively per type.
  final Map<String, dynamic> payload;

  final bool read;
  final DateTime createdAt;
}
