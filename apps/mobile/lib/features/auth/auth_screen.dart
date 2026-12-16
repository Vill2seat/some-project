import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../api/api_exception.dart';
import '../../app/app.dart';
import '../../design_system/components.dart';
import '../../design_system/mma_theme.dart';

/// Auth screen: email + password, sign in / sign up. The backend issues the
/// JWT pair; the client only stores it securely. No guest mode, no social
/// hooks — a quiet door into the career (docs/vision.md §1.2).
class AuthScreen extends ConsumerStatefulWidget {
  const AuthScreen({super.key});

  @override
  ConsumerState<AuthScreen> createState() => _AuthScreenState();
}

class _AuthScreenState extends ConsumerState<AuthScreen> {
  final _emailController = TextEditingController();
  final _passwordController = TextEditingController();
  final _formKey = GlobalKey<FormState>();
  bool _isRegister = false;
  bool _submitting = false;
  String? _error;

  @override
  void dispose() {
    _emailController.dispose();
    _passwordController.dispose();
    super.dispose();
  }

  Future<void> _submit() async {
    if (!_formKey.currentState!.validate() || _submitting) return;
    setState(() {
      _submitting = true;
      _error = null;
    });
    try {
      final email = _emailController.text.trim();
      final password = _passwordController.text;
      if (_isRegister) {
        await ref.read(authControllerProvider.notifier).register(
              email,
              password,
            );
      } else {
        await ref.read(authControllerProvider.notifier).login(
              email,
              password,
            );
      }
      // The entry gate switches to the session/onboarding on success.
    } on ApiException {
      if (!mounted) return;
      setState(() => _error = context.l10n.authError);
    } on Object {
      if (!mounted) return;
      setState(() => _error = context.l10n.authError);
    } finally {
      if (mounted) setState(() => _submitting = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.symmetric(
              horizontal: DsSpacing.screenH,
              vertical: DsSpacing.screenV,
            ),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Form(
                key: _formKey,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      l10n.appTitle,
                      style: DsTypography.display.copyWith(
                        color: DsColors.gold,
                      ),
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: DsSpacing.xs),
                    Text(
                      l10n.authTagline,
                      style: DsTypography.bodySecondary,
                      textAlign: TextAlign.center,
                    ),
                    const SizedBox(height: DsSpacing.xxl),
                    TextFormField(
                      key: const Key('auth_email'),
                      controller: _emailController,
                      decoration: InputDecoration(
                        labelText: l10n.authEmail,
                        filled: true,
                        fillColor: DsColors.surface,
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(DsRadius.button),
                        ),
                      ),
                      keyboardType: TextInputType.emailAddress,
                      autocorrect: false,
                      validator: (value) =>
                          value != null && value.contains('@')
                              ? null
                              : l10n.authError,
                    ),
                    const SizedBox(height: DsSpacing.m),
                    TextFormField(
                      key: const Key('auth_password'),
                      controller: _passwordController,
                      decoration: InputDecoration(
                        labelText: l10n.authPassword,
                        filled: true,
                        fillColor: DsColors.surface,
                        border: OutlineInputBorder(
                          borderRadius: BorderRadius.circular(DsRadius.button),
                        ),
                      ),
                      obscureText: true,
                      validator: (value) =>
                          value != null && value.length >= 6
                              ? null
                              : l10n.authPasswordShort,
                    ),
                    if (_error != null) ...[
                      const SizedBox(height: DsSpacing.m),
                      Text(
                        _error!,
                        style: DsTypography.caption.copyWith(
                          color: DsColors.danger,
                        ),
                        textAlign: TextAlign.center,
                      ),
                    ],
                    const SizedBox(height: DsSpacing.l),
                    DsPrimaryButton(
                      label: _isRegister ? l10n.authRegister : l10n.authEnter,
                      onPressed: _submit,
                      progress: _submitting,
                    ),
                    const SizedBox(height: DsSpacing.m),
                    DsSecondaryButton(
                      label: _isRegister
                          ? l10n.authSwitchToLogin
                          : l10n.authSwitchToRegister,
                      onPressed: _submitting
                          ? null
                          : () => setState(() {
                                _isRegister = !_isRegister;
                                _error = null;
                              }),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }
}
