import 'package:flutter/material.dart';

import '../../domain/character_condition.dart';

/// Animated fighter state (docs/vision.md §1.3): бодр → устал → измотан →
/// травмирован. Purely presentational — the state comes from the server's
/// qualitative condition; the client only chooses how it moves and looks.
class FighterStateAvatar extends StatefulWidget {
  const FighterStateAvatar({
    required this.condition,
    this.size = 96,
    super.key,
  });

  final FighterCondition condition;
  final double size;

  @override
  State<FighterStateAvatar> createState() => _FighterStateAvatarState();
}

class _FighterStateAvatarState extends State<FighterStateAvatar>
    with SingleTickerProviderStateMixin {
  late final AnimationController _breath = AnimationController(
    vsync: this,
    duration: _breathDuration,
  )..repeat(reverse: true);

  Duration get _breathDuration => switch (widget.condition) {
        // Fresh: light, quick breathing. Exhausted: heavy, slow.
        FighterCondition.fresh => const Duration(milliseconds: 1400),
        FighterCondition.tired => const Duration(milliseconds: 2200),
        FighterCondition.worn => const Duration(milliseconds: 2700),
        FighterCondition.exhausted => const Duration(milliseconds: 3200),
        FighterCondition.injured => const Duration(milliseconds: 3600),
      };

  @override
  void didUpdateWidget(covariant FighterStateAvatar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.condition != widget.condition) {
      _breath.duration = _breathDuration;
      _breath.repeat(reverse: true);
    }
  }

  @override
  void dispose() {
    _breath.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final condition = widget.condition;
    final color = condition.color;

    return AnimatedBuilder(
      animation: _breath,
      builder: (context, child) {
        final t = Curves.easeInOut.transform(_breath.value);
        final slump = switch (condition) {
          FighterCondition.fresh => 0.0,
          FighterCondition.tired => 4.0,
          FighterCondition.worn => 7.0,
          FighterCondition.exhausted => 9.0,
          FighterCondition.injured => 6.0,
        };
        return Transform.translate(
          offset: Offset(0, slump + (1 - t) * 2),
          child: Transform.scale(
            scale: 1 + t * (condition == FighterCondition.fresh ? 0.05 : 0.02),
            child: child,
          ),
        );
      },
      child: Container(
        width: widget.size,
        height: widget.size,
        decoration: BoxDecoration(
          shape: BoxShape.circle,
          color: color.withOpacity(0.12),
          border: Border.all(color: color.withOpacity(0.5)),
        ),
        child: Stack(
          alignment: Alignment.center,
          children: [
            Icon(
              _icon,
              size: widget.size * 0.52,
              color: color,
            ),
            if (condition == FighterCondition.injured)
              Positioned(
                right: widget.size * 0.16,
                top: widget.size * 0.16,
                child: Icon(
                  Icons.healing,
                  size: widget.size * 0.24,
                  color: color,
                ),
              ),
          ],
        ),
      ),
    );
  }

  IconData get _icon => switch (widget.condition) {
        FighterCondition.fresh => Icons.accessibility_new,
        FighterCondition.tired => Icons.accessibility,
        FighterCondition.worn => Icons.fitness_center,
        FighterCondition.exhausted => Icons.airline_seat_flat,
        FighterCondition.injured => Icons.personal_injury,
      };
}
