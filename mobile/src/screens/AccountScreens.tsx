import React, { useEffect, useRef, useState } from 'react';
import { Alert, Switch, Text, View } from 'react-native';
import Animated, { FadeInDown, ZoomIn } from 'react-native-reanimated';
import { useMutation } from '@tanstack/react-query';
import { useAuth } from '../auth/AuthContext';
import { authApi } from '../api/endpoints';
import { errorMessage } from '../api/client';
import type { NotificationType } from '../api/types';
import { BackBar, Button, Card, FadeIn, Field, RichText, RichTitle, Screen, Toggle, styles } from '../components/UI';
import { OtpHandle, OtpInput, PasswordField, PasswordStrength, ResendTimer } from '../components/AuthInputs';
import Doodle from '../components/Doodle';
import { Icon, IonName } from '../components/Icon';
import { colors, spacing, type } from '../theme';
import { apiErrorDetails, serverFieldErrors, validateEmail, validatePassword } from '../utils/validation';
import { AuthHeader } from './AuthScreens';
import type { ScreenProps } from '../navigation/types';

const maskEmail = (e: string) => e.replace(/^(.)(.*)(.@.*)$/, (_m, a: string, mid: string, b: string) => a + '•'.repeat(Math.min(mid.length, 6)) + b);

// ------------------------------------------------------------------ forgot password
export function ForgotPasswordScreen({ navigation, route }: ScreenProps<'ForgotPassword'>) {
  const [email, setEmail] = useState(route.params?.email || '');
  const [error, setError] = useState<string>();
  const send = useMutation({
    mutationFn: () => authApi.forgotPassword(email.trim().toLowerCase()),
    onSuccess: (r) => navigation.navigate('ResetCode', { email: email.trim().toLowerCase(), retryAfter: r.retryAfter }),
    onError: (e) => Alert.alert('Could not send code', errorMessage(e)),
  });
  const submit = () => {
    const err = validateEmail(email);
    setError(err);
    if (!err) send.mutate();
  };
  return (
    <Screen bottomInset={40}>
      <AuthHeader onBack={() => navigation.goBack()} title="Forgot your\n**password?**" />
      <FadeIn index={1}>
        <View style={{ alignItems: 'center', marginBottom: spacing.xl }}>
          <Doodle main="lock-reset" satellites={['email-outline', 'key-variant', 'shield-check-outline']} fill={colors.peachStrong} size={170} />
        </View>
        <RichText text="Enter the email you signed up with. We'll send a **6-digit code** to reset your password." style={{ marginBottom: spacing.xl }} />
        <Field label="Email" value={email} onChangeText={(v) => { setEmail(v); setError(undefined); }} error={error} autoCapitalize="none" keyboardType="email-address" autoComplete="email" placeholder="you@farm.com" onSubmitEditing={submit} returnKeyType="send" />
        <Button title="Send code" iconRight="paper-plane-outline" onPress={submit} loading={send.isPending} />
      </FadeIn>
    </Screen>
  );
}

export function ResetCodeScreen({ navigation, route }: ScreenProps<'ResetCode'>) {
  const { email } = route.params;
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [cooldown, setCooldown] = useState(route.params.retryAfter ?? 60);
  const otp = useRef<OtpHandle>(null);

  const verify = useMutation({
    mutationFn: (c: string) => authApi.verifyResetCode(email, c),
    onSuccess: (resetToken) => navigation.replace('NewPassword', { resetToken, email }),
    onError: (e) => {
      const d = apiErrorDetails(e);
      setError(d.attemptsLeft ? `${errorMessage(e)} ${d.attemptsLeft} ${d.attemptsLeft === 1 ? 'try' : 'tries'} left.` : errorMessage(e));
      otp.current?.shake();
      setCode('');
    },
  });
  const resend = useMutation({
    mutationFn: () => authApi.forgotPassword(email),
    onSuccess: (r) => {
      setError(undefined);
      setCooldown(r.retryAfter + Math.random() * 0.001); // new value restarts the timer
    },
    onError: (e) => Alert.alert('Could not resend', errorMessage(e)),
  });

  return (
    <Screen bottomInset={40}>
      <AuthHeader onBack={() => navigation.goBack()} title="Check your\n**inbox**" />
      <FadeIn index={1}>
        <RichText text={`We sent a 6-digit code to **${maskEmail(email)}**. It expires in 10 minutes.`} style={{ marginBottom: spacing.xxl }} />
        <OtpInput ref={otp} value={code} onChange={(v) => { setCode(v); if (error) setError(undefined); }} onComplete={(c) => verify.mutate(c)} error={!!error} />
        {error ? (
          <Animated.View entering={FadeInDown.springify()} style={[styles.rowCenter, { justifyContent: 'center', marginTop: spacing.lg }]}>
            <Icon name="alert-circle" size={16} color={colors.danger} />
            <Text style={[type.small, { color: colors.danger, marginLeft: 6, flexShrink: 1 }]}>{error}</Text>
          </Animated.View>
        ) : null}
        <Button title="Verify code" iconRight="arrow-forward" onPress={() => verify.mutate(code)} loading={verify.isPending} disabled={code.length < 6} style={{ marginTop: spacing.xxl }} />
        <ResendTimer seconds={Math.round(cooldown)} onResend={() => resend.mutate()} loading={resend.isPending} />
        <Text style={[type.tiny, { textAlign: 'center', marginTop: spacing.lg }]}>No email? Check spam, or make sure the address is right.</Text>
      </FadeIn>
    </Screen>
  );
}

export function NewPasswordScreen({ navigation, route }: ScreenProps<'NewPassword'>) {
  const { acceptSession } = useAuth();
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [serverError, setServerError] = useState<string>();
  const pwError = validatePassword(pw, route.params.email);
  const confirmError = confirm !== pw ? 'Passwords do not match' : undefined;

  const reset = useMutation({
    mutationFn: () => authApi.resetPassword(route.params.resetToken, pw),
    onSuccess: async (res) => {
      Alert.alert('Password updated', 'You are signed in. Other devices were signed out.');
      await acceptSession(res); // switches to the signed-in app
    },
    onError: (e) => {
      const d = apiErrorDetails(e);
      if (d.reason === 'RESET_EXPIRED') {
        Alert.alert('Session expired', 'Please request a new code.', [{ text: 'OK', onPress: () => navigation.popToTop() }]);
        return;
      }
      setServerError(serverFieldErrors(e).password || errorMessage(e));
    },
  });
  const submit = () => {
    setSubmitted(true);
    if (!pwError && !confirmError) reset.mutate();
  };
  return (
    <Screen bottomInset={40}>
      <AuthHeader onBack={() => navigation.popToTop()} title="Set a new\n**password**" />
      <FadeIn index={1}>
        <Animated.View entering={ZoomIn.springify()} style={[styles.rowCenter, { alignSelf: 'flex-start', backgroundColor: colors.successSoft, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6, marginBottom: spacing.xl }]}>
          <Icon name="checkmark-circle" size={16} color={colors.success} />
          <Text style={[type.small, { color: colors.success, marginLeft: 6, fontWeight: '700' }]}>Code verified</Text>
        </Animated.View>
        <PasswordField label="New password" value={pw} onChangeText={(v) => { setPw(v); setServerError(undefined); }} error={(submitted ? pwError : undefined) || serverError} autoFocus autoComplete="new-password" textContentType="newPassword" />
        <PasswordStrength password={pw} email={route.params.email} />
        <PasswordField label="Confirm password" value={confirm} onChangeText={setConfirm} error={confirm || submitted ? confirmError : undefined} autoComplete="new-password" textContentType="newPassword" onSubmitEditing={submit} />
        <Button title="Update password" icon="lock-closed" onPress={submit} loading={reset.isPending} />
      </FadeIn>
    </Screen>
  );
}

// ------------------------------------------------------------------ verify email
export function VerifyEmailScreen({ navigation }: ScreenProps<'VerifyEmail'>) {
  const { user, setUser } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string>();
  const [cooldown, setCooldown] = useState(45);
  const [done, setDone] = useState(false);
  const otp = useRef<OtpHandle>(null);

  const verify = useMutation({
    mutationFn: (c: string) => authApi.verifyEmail(c),
    onSuccess: (u) => {
      setDone(true);
      setUser(u);
      setTimeout(() => navigation.goBack(), 1400);
    },
    onError: (e) => {
      const d = apiErrorDetails(e);
      setError(d.attemptsLeft ? `${errorMessage(e)} ${d.attemptsLeft} ${d.attemptsLeft === 1 ? 'try' : 'tries'} left.` : errorMessage(e));
      otp.current?.shake();
      setCode('');
    },
  });
  const resend = useMutation({
    mutationFn: () => authApi.resendVerification(),
    onSuccess: () => {
      setError(undefined);
      setCooldown(60 + Math.random() * 0.001);
    },
    onError: (e) => {
      const d = apiErrorDetails(e);
      if (d.retryAfter) setCooldown(d.retryAfter + Math.random() * 0.001);
      else Alert.alert('Could not resend', errorMessage(e));
    },
  });

  useEffect(() => {
    if (user?.emailVerified && !done) navigation.goBack();
  }, [user?.emailVerified, done, navigation]);

  return (
    <Screen bottomInset={40}>
      <BackBar onBack={() => navigation.goBack()} />
      {done ? (
        <Animated.View entering={ZoomIn.springify()} style={{ alignItems: 'center', marginTop: spacing.xxl * 2 }}>
          <View style={{ width: 110, height: 110, borderRadius: 55, backgroundColor: colors.limeStrong, alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="checkmark" size={56} />
          </View>
          <Text style={[type.h1, { marginTop: spacing.xl }]}>Email verified</Text>
          <Text style={type.small}>Email alerts and team invites are unlocked.</Text>
        </Animated.View>
      ) : (
        <FadeIn>
          <RichTitle text={'Verify your\n**email**'} size={36} />
          <View style={{ alignItems: 'center', marginVertical: spacing.xl }}>
            <Doodle main="email-check-outline" satellites={['bell-ring-outline', 'account-group-outline', 'shield-check-outline']} fill={colors.limeStrong} size={160} />
          </View>
          <RichText text={`Enter the code we sent to **${user?.email}**. Verifying turns on **email alerts** and lets you accept **team invites**.`} style={{ marginBottom: spacing.xl }} />
          <OtpInput ref={otp} value={code} onChange={(v) => { setCode(v); if (error) setError(undefined); }} onComplete={(c) => verify.mutate(c)} error={!!error} />
          {error ? (
            <Animated.View entering={FadeInDown.springify()} style={[styles.rowCenter, { justifyContent: 'center', marginTop: spacing.lg }]}>
              <Icon name="alert-circle" size={16} color={colors.danger} />
              <Text style={[type.small, { color: colors.danger, marginLeft: 6, flexShrink: 1 }]}>{error}</Text>
            </Animated.View>
          ) : null}
          <Button title="Verify" iconRight="arrow-forward" onPress={() => verify.mutate(code)} loading={verify.isPending} disabled={code.length < 6} style={{ marginTop: spacing.xxl }} />
          <ResendTimer seconds={Math.round(cooldown)} onResend={() => resend.mutate()} loading={resend.isPending} />
        </FadeIn>
      )}
    </Screen>
  );
}

/** Small nudge card shown on Dashboard / Profile until the email is verified. */
export function VerifyEmailBanner({ onPress }: { onPress: () => void }) {
  const { user } = useAuth();
  if (!user || user.emailVerified) return null;
  return (
    <Card tone="peach" onPress={onPress} index={0}>
      <View style={styles.row}>
        <View style={[styles.iconCircle, { backgroundColor: colors.peachStrong }]}><Icon name="mail-unread-outline" size={18} /></View>
        <View style={{ flex: 1 }}>
          <Text style={type.h3}>Verify your email</Text>
          <Text style={[type.tiny, { color: colors.text }]}>Needed for email alerts and team invites</Text>
        </View>
        <Icon name="chevron-forward" size={18} />
      </View>
    </Card>
  );
}

// ------------------------------------------------------------------ email alerts
const ALERT_TYPES: { type: NotificationType; label: string; hint: string; icon: IonName }[] = [
  { type: 'DOSE_DUE', label: 'Medicine due', hint: 'Shortly before each scheduled dose', icon: 'medkit-outline' },
  { type: 'DOSE_MISSED', label: 'Missed doses', hint: 'When a dose was not recorded in time', icon: 'alert-circle-outline' },
  { type: 'REMINDER', label: 'Reminders', hint: 'Vaccinations, check-ups, deworming', icon: 'alarm-outline' },
  { type: 'HEALTH_ALERT', label: 'Health alerts', hint: 'Serious illness, fever, high AI risk', icon: 'pulse-outline' },
  { type: 'WEIGHT_ALERT', label: 'Weight loss', hint: 'Sudden drop between weigh-ins', icon: 'trending-down-outline' },
  { type: 'AI_REPORT_READY', label: 'AI reports', hint: 'When an analysis is finished', icon: 'sparkles-outline' },
  { type: 'WEATHER_ALERT', label: 'Weather', hint: 'Heat, cold and storm warnings for the herd', icon: 'partly-sunny-outline' },
  { type: 'STOCK_ALERT', label: 'Stock', hint: 'Running low or about to expire', icon: 'cube-outline' },
];
const DEFAULT_TYPES = ALERT_TYPES.map((a) => a.type);

export function EmailAlertsScreen({ navigation }: ScreenProps<'EmailAlerts'>) {
  const { user, setUser } = useAuth();
  const [enabled, setEnabled] = useState(user?.emailAlerts ?? true);
  const [types, setTypes] = useState<NotificationType[]>(user?.emailAlertTypes ?? DEFAULT_TYPES);

  const save = useMutation({
    mutationFn: (body: { emailAlerts?: boolean; emailAlertTypes?: NotificationType[] }) => authApi.updateMe(body),
    onSuccess: (u) => setUser(u),
    onError: (e) => Alert.alert('Could not save', errorMessage(e)),
  });
  const test = useMutation({
    mutationFn: () => authApi.testEmail(),
    onSuccess: () => Alert.alert('Test email sent', `Check ${user?.email} (and the spam folder).`),
    onError: (e) => Alert.alert('Could not send', errorMessage(e)),
  });

  const toggleAll = (v: boolean) => {
    setEnabled(v);
    save.mutate({ emailAlerts: v });
  };
  const toggleType = (t: NotificationType, v: boolean) => {
    const next = v ? [...types, t] : types.filter((x) => x !== t);
    setTypes(next);
    save.mutate({ emailAlertTypes: next });
  };

  return (
    <Screen>
      <BackBar onBack={() => navigation.goBack()} />
      <FadeIn>
        <RichTitle text={'Email\n**alerts**'} size={36} />
        <Text style={[type.small, { marginTop: spacing.sm, marginBottom: spacing.xl }]}>Alerts for your herd and farms shared with you, sent to {user?.email}.</Text>
      </FadeIn>

      {!user?.emailVerified ? (
        <Card tone="pink" index={1}>
          <Text style={type.h3}>Verify your email first</Text>
          <Text style={[type.small, { color: colors.text, marginVertical: spacing.sm }]}>We only send alerts to a confirmed address.</Text>
          <Button small title="Verify now" icon="mail-outline" onPress={() => navigation.navigate('VerifyEmail')} style={{ alignSelf: 'flex-start' }} />
        </Card>
      ) : null}

      <FadeIn index={2}>
        <Toggle label="Send me email alerts" icon="mail-outline" value={enabled} onChange={toggleAll} />
      </FadeIn>

      <View style={{ opacity: enabled ? 1 : 0.45 }} pointerEvents={enabled ? 'auto' : 'none'}>
        {ALERT_TYPES.map((a, i) => {
          const on = types.includes(a.type);
          return (
            <FadeIn key={a.type} index={3 + i}>
              <Card style={{ paddingVertical: spacing.md }}>
                <View style={styles.rowBetween}>
                  <View style={[styles.rowCenter, { flex: 1 }]}>
                    <View style={[styles.iconCircle, { backgroundColor: on ? colors.lime : colors.soft }]}>
                      <Icon name={a.icon} size={18} color={on ? colors.ink : colors.muted} />
                    </View>
                    <View style={{ marginLeft: spacing.md, flex: 1 }}>
                      <Text style={type.body}>{a.label}</Text>
                      <Text style={type.tiny}>{a.hint}</Text>
                    </View>
                  </View>
                  <SwitchPill value={on} onChange={(v) => toggleType(a.type, v)} />
                </View>
              </Card>
            </FadeIn>
          );
        })}
      </View>

      <Button variant="outline" icon="paper-plane-outline" title="Send a test email" onPress={() => test.mutate()} loading={test.isPending} disabled={!user?.emailVerified} style={{ marginTop: spacing.lg }} />
      <Text style={[type.tiny, { textAlign: 'center', marginTop: spacing.md }]}>In-app and phone alarms are not affected by these settings.</Text>
    </Screen>
  );
}

function SwitchPill({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }) {
  return <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.ink, false: colors.border }} />;
}
