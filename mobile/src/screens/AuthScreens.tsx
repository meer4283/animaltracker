import React, { useEffect, useRef, useState } from 'react';
import { Alert, Dimensions, Pressable, Text, View } from 'react-native';
import Animated, {
  Extrapolation, FadeInDown, interpolate, interpolateColor, useAnimatedRef, useAnimatedScrollHandler,
  useAnimatedStyle, useSharedValue, withTiming, Easing, SharedValue,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { SavedAccountsList } from '../components/Accounts';
import { useAuth } from '../auth/AuthContext';
import { errorMessage } from '../api/client';
import { Button, Field, IconButton, RichText, RichTitle, Screen, styles } from '../components/UI';
import Doodle from '../components/Doodle';
import ServerSetting from '../components/ServerSetting';
import { PasswordField, PasswordStrength } from '../components/AuthInputs';
import { Icon } from '../components/Icon';
import { serverFieldErrors, validateEmail, validateName, validatePassword, validatePhone } from '../utils/validation';
import type { MdiName } from '../components/Icon';
import { colors, spacing, type } from '../theme';
import type { ScreenProps } from '../navigation/types';

const { width: W } = Dimensions.get('window');
const SLIDE_MS = 4500;

const SLIDES: { tone: string; strong: string; title: string; body: string; main: MdiName; sats: MdiName[] }[] = [
  {
    tone: colors.pink,
    strong: colors.pinkStrong,
    title: 'Know\nYour Herd',
    body: 'Keep **purchase, weight and photos** of every animal on one living timeline.',
    main: 'cow',
    sats: ['scale-bathroom', 'camera-outline', 'cart-outline'],
  },
  {
    tone: colors.lime,
    strong: colors.limeStrong,
    title: 'Never Miss\na Dose',
    body: '**Medicine schedules** with smart alerts, so every dose is given on time.',
    main: 'pill',
    sats: ['needle', 'bell-ring-outline', 'calendar-check-outline'],
  },
  {
    tone: colors.peach,
    strong: colors.peachStrong,
    title: 'Ask an\nAI Vet',
    body: '**Claude and OpenAI** experts read your records: vet, medicine, gynecology and growth.',
    main: 'stethoscope',
    sats: ['robot-outline', 'gender-female', 'chart-line'],
  },
];

function ProgressSegment({ i, index, progress }: { i: number; index: number; progress: SharedValue<number> }) {
  const a = useAnimatedStyle(() => ({
    width: `${(i < index ? 1 : i === index ? progress.value : 0) * 100}%`,
  }));
  return (
    <View style={{ flex: 1, height: 3, borderRadius: 2, backgroundColor: 'rgba(20,20,20,0.15)', overflow: 'hidden' }}>
      <Animated.View style={[{ height: 3, backgroundColor: colors.ink }, a]} />
    </View>
  );
}

function Slide({ i, scrollX }: { i: number; scrollX: SharedValue<number> }) {
  const s = SLIDES[i];
  const range = [(i - 1) * W, i * W, (i + 1) * W];
  const titleA = useAnimatedStyle(() => ({
    opacity: interpolate(scrollX.value, range, [0, 1, 0], Extrapolation.CLAMP),
    transform: [{ translateX: interpolate(scrollX.value, range, [W * 0.35, 0, -W * 0.35], Extrapolation.CLAMP) }],
  }));
  const artA = useAnimatedStyle(() => ({
    transform: [
      { scale: interpolate(scrollX.value, range, [0.6, 1, 0.6], Extrapolation.CLAMP) },
      { rotate: `${interpolate(scrollX.value, range, [25, 0, -25], Extrapolation.CLAMP)}deg` },
    ],
  }));
  const bodyA = useAnimatedStyle(() => ({
    opacity: interpolate(scrollX.value, range, [0, 1, 0], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(scrollX.value, range, [30, 0, 30], Extrapolation.CLAMP) }],
  }));
  return (
    <View style={{ width: W, paddingHorizontal: 28 }}>
      <Animated.View style={titleA}>
        <Text style={[type.display, { fontSize: 52, lineHeight: 54 }]}>{s.title}</Text>
      </Animated.View>
      <Animated.View style={[{ alignItems: 'center', marginVertical: 28 }, artA]}>
        <Doodle main={s.main} satellites={s.sats} fill={s.strong} size={Math.min(250, W * 0.62)} />
      </Animated.View>
      <Animated.View style={bodyA}>
        <RichText text={s.body} style={{ fontSize: 19, lineHeight: 26 }} />
      </Animated.View>
    </View>
  );
}

export function OnboardingScreen({ navigation }: ScreenProps<'Onboarding'>) {
  const insets = useSafeAreaInsets();
  const ref = useAnimatedRef<Animated.ScrollView>();
  const scrollX = useSharedValue(0);
  const progress = useSharedValue(0);
  const [index, setIndex] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const onScroll = useAnimatedScrollHandler((e) => {
    scrollX.value = e.contentOffset.x;
  });

  // Story-style auto advance with a filling progress bar.
  useEffect(() => {
    progress.value = 0;
    progress.value = withTiming(1, { duration: SLIDE_MS, easing: Easing.linear });
    timer.current = setTimeout(() => {
      const next = (index + 1) % SLIDES.length;
      ref.current?.scrollTo({ x: next * W, animated: true });
      setIndex(next);
    }, SLIDE_MS);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [index, progress, ref]);

  const bg = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(scrollX.value, SLIDES.map((_, i) => i * W), SLIDES.map((s) => s.tone)),
  }));

  return (
    <Animated.View style={[{ flex: 1, paddingTop: insets.top + 16, paddingBottom: insets.bottom + 20 }, bg]}>
      <View style={{ flexDirection: 'row', gap: 8, paddingHorizontal: 28, marginBottom: 36 }}>
        {SLIDES.map((_, i) => <ProgressSegment key={i} i={i} index={index} progress={progress} />)}
      </View>
      <Animated.ScrollView
        ref={ref}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onScroll={onScroll}
        scrollEventThrottle={16}
        onMomentumScrollEnd={(e) => setIndex(Math.round(e.nativeEvent.contentOffset.x / W))}
        style={{ flex: 1 }}
      >
        {SLIDES.map((_, i) => <Slide key={i} i={i} scrollX={scrollX} />)}
      </Animated.ScrollView>
      <Animated.View entering={FadeInDown.delay(300).springify()} style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 28, gap: 18 }}>
        <Button title="Log In" onPress={() => navigation.navigate('Login')} style={{ paddingHorizontal: 40 }} />
        <Pressable onPress={() => navigation.navigate('Register')} style={{ flex: 1 }}>
          <Text style={[type.small, { color: colors.ink }]}>
            Don't have account? <Text style={{ fontWeight: '700' }}>Create now</Text>
          </Text>
        </Pressable>
      </Animated.View>
    </Animated.View>
  );
}

export function LoginScreen({ navigation }: ScreenProps<'Login'>) {
  const { signIn } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);

  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});

  const submit = async () => {
    const next = { email: validateEmail(email), password: password ? undefined : 'Password is required' };
    setErrors(next);
    if (next.email || next.password) return;
    setLoading(true);
    try {
      await signIn(email.trim(), password);
    } catch (e) {
      Alert.alert('Login failed', errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen bottomInset={40}>
      <AuthHeader onBack={() => (navigation.canGoBack() ? navigation.goBack() : navigation.replace('Onboarding'))} title="Welcome **back**,\nlet's check\non the **herd**" />
      <Animated.View entering={FadeInDown.delay(120).springify()}>
        <SavedAccountsList onNeedsLogin={(e) => { setEmail(e); setPassword(''); }} />
        <Field label="Email" value={email} onChangeText={(v) => { setEmail(v); if (errors.email) setErrors((x) => ({ ...x, email: undefined })); }} error={errors.email} autoCapitalize="none" keyboardType="email-address" autoComplete="email" placeholder="you@farm.com" />
        <PasswordField label="Password" value={password} onChangeText={(v) => { setPassword(v); if (errors.password) setErrors((x) => ({ ...x, password: undefined })); }} error={errors.password} autoComplete="password" onSubmitEditing={submit} placeholder="••••••••" />
        <Pressable onPress={() => navigation.navigate('ForgotPassword', { email: email.trim() || undefined })} hitSlop={8} style={{ alignSelf: 'flex-end', marginTop: -spacing.sm, marginBottom: spacing.lg }}>
          <Text style={[type.small, { color: colors.ink, fontWeight: '700' }]}>Forgot password?</Text>
        </Pressable>
        <Button title="Log In" iconRight="arrow-forward" onPress={submit} loading={loading} />
        <Pressable onPress={() => navigation.replace('Register')} style={{ marginTop: spacing.xl, alignItems: 'center' }}>
          <Text style={type.small}>
            Don't have account? <Text style={{ color: colors.ink, fontWeight: '700' }}>Create now</Text>
          </Text>
        </Pressable>
        <ServerSetting />
      </Animated.View>
    </Screen>
  );
}

type RegForm = { name: string; email: string; password: string; confirm: string; farmName: string; phone: string };

function validateRegister(f: RegForm) {
  return {
    name: validateName(f.name),
    email: validateEmail(f.email),
    password: f.password ? validatePassword(f.password, f.email) : 'Password is required',
    confirm: f.confirm !== f.password ? 'Passwords do not match' : undefined,
    phone: validatePhone(f.phone),
    farmName: f.farmName.trim().length > 150 ? 'Farm name is too long' : undefined,
  } as Partial<Record<keyof RegForm, string>>;
}

export function RegisterScreen({ navigation }: ScreenProps<'Register'>) {
  const { signUp } = useAuth();
  const [form, setForm] = useState<RegForm>({ name: '', email: '', password: '', confirm: '', farmName: '', phone: '' });
  const [touched, setTouched] = useState<Partial<Record<keyof RegForm, boolean>>>({});
  const [serverErrors, setServerErrors] = useState<Record<string, string>>({});
  const [submitted, setSubmitted] = useState(false);
  const [loading, setLoading] = useState(false);
  const errors = validateRegister(form);
  const show = (k: keyof RegForm) => (submitted || touched[k] ? errors[k] : undefined) || serverErrors[k];
  const set = (k: keyof RegForm) => (v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    if (serverErrors[k]) setServerErrors(({ [k]: _drop, ...rest }) => rest);
  };
  const blur = (k: keyof RegForm) => () => setTouched((t) => ({ ...t, [k]: true }));
  const valid = Object.values(errors).every((e) => !e);

  const submit = async () => {
    setSubmitted(true);
    if (!valid) return;
    setLoading(true);
    try {
      await signUp({
        name: form.name.trim(),
        email: form.email.trim().toLowerCase(),
        password: form.password,
        farmName: form.farmName.trim() || undefined,
        phone: form.phone.trim() || undefined,
        timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      });
    } catch (e) {
      const fe = serverFieldErrors(e);
      if (Object.keys(fe).length) setServerErrors(fe);
      else Alert.alert('Sign up failed', errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <Screen bottomInset={40}>
      <AuthHeader onBack={() => navigation.goBack()} title="Create your\n**farm** account" />
      <Animated.View entering={FadeInDown.delay(120).springify()}>
        <Field label="Full name" value={form.name} onChangeText={set('name')} onBlur={blur('name')} error={show('name')} autoComplete="name" textContentType="name" placeholder="Ayesha Khan" />
        <Field label="Email" value={form.email} onChangeText={set('email')} onBlur={blur('email')} error={show('email')} autoCapitalize="none" keyboardType="email-address" autoComplete="email" placeholder="you@farm.com" />
        <PasswordField label="Password" value={form.password} onChangeText={set('password')} onBlur={blur('password')} error={submitted || serverErrors.password ? show('password') : undefined} autoComplete="new-password" textContentType="newPassword" placeholder="At least 8 characters" />
        <PasswordStrength password={form.password} email={form.email} />
        <PasswordField label="Confirm password" value={form.confirm} onChangeText={set('confirm')} onBlur={blur('confirm')} error={form.confirm ? show('confirm') : submitted ? errors.confirm : undefined} autoComplete="new-password" textContentType="newPassword" placeholder="Type it again" />
        <Field label="Farm name (optional)" value={form.farmName} onChangeText={set('farmName')} error={show('farmName')} placeholder="Green Valley Dairy" />
        <Field label="Phone (optional)" value={form.phone} onChangeText={set('phone')} onBlur={blur('phone')} error={show('phone')} keyboardType="phone-pad" autoComplete="tel" placeholder="+92 300 1234567" />
        <Button title="Create account" iconRight="arrow-forward" onPress={submit} loading={loading} disabled={submitted && !valid} />
        <View style={[styles.rowCenter, { justifyContent: 'center', marginTop: spacing.lg }]}>
          <Icon name="mail-outline" size={14} color={colors.muted} />
          <Text style={[type.small, { marginLeft: 6 }]}>We'll email you a code to verify your address.</Text>
        </View>
        <Pressable onPress={() => navigation.replace('Login')} style={{ marginTop: spacing.lg, alignItems: 'center' }}>
          <Text style={type.small}>
            Already have an account? <Text style={{ color: colors.ink, fontWeight: '700' }}>Log in</Text>
          </Text>
        </Pressable>
      </Animated.View>
    </Screen>
  );
}

export function AuthHeader({ title, onBack }: { title: string; onBack: () => void }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={{ paddingTop: insets.top, marginBottom: spacing.xxl }}>
      <View style={{ marginBottom: spacing.xl }}>
        <IconButton icon="chevron-back" variant="dark" onPress={onBack} accessibilityLabel="Back" />
      </View>
      <Animated.View entering={FadeInDown.springify()}>
        <RichTitle text={title.replace(/\\n/g, '\n')} size={38} />
      </Animated.View>
    </View>
  );
}

