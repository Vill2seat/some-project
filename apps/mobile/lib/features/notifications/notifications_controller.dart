import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/providers.dart';
import '../../domain/notification.dart';

/// Functional notifications (docs/vision.md §1.2): the list the server
/// sent and one mark-all-read action. No retention mechanics — the badge
/// is an unread counter, not a "come back" device.
class NotificationsController extends AsyncNotifier<List<PlayerNotification>> {
  @override
  Future<List<PlayerNotification>> build() =>
      ref.read(notificationsRepositoryProvider).getNotifications();

  int get unreadCount =>
      (state.value ?? const []).where((n) => !n.read).length;

  Future<void> markAllRead() async {
    await ref.read(notificationsRepositoryProvider).markAllRead();
    final current = state.value ?? const <PlayerNotification>[];
    state = AsyncData([
      for (final notification in current)
        if (notification.read) notification else _readCopy(notification),
    ]);
  }

  Future<void> refresh() async {
    state = const AsyncLoading<List<PlayerNotification>>()
        .copyWithPrevious(state);
    state = await AsyncValue.guard(
      () => ref.read(notificationsRepositoryProvider).getNotifications(),
    );
  }
}

PlayerNotification _readCopy(PlayerNotification n) => PlayerNotification(
      id: n.id,
      type: n.type,
      payload: n.payload,
      read: true,
      createdAt: n.createdAt,
    );

final notificationsProvider = AsyncNotifierProvider<NotificationsController,
    List<PlayerNotification>>(NotificationsController.new);
