"""Generates the bundled alarm ringtones (original synthesized sounds).
Usage: python3 scripts/make-alarm-sounds.py  (writes to Android res/raw and iOS Sounds)"""
import math, wave, struct, sys, os
SR = 22050
OUTS = ["android/app/src/main/res/raw", "ios/AnimalTracker/Sounds"]
def write(name, samples):
    peak = max(1e-9, max(abs(s) for s in samples))
    data = b''.join(struct.pack('<h', int(max(-1, min(1, s / peak * 0.89)) * 32767)) for s in samples)
    for out in OUTS:
        os.makedirs(out, exist_ok=True)
        with wave.open(os.path.join(out, name + '.wav'), 'w') as w:
            w.setnchannels(1); w.setsampwidth(2); w.setframerate(SR)
            w.writeframes(data)
def buf(sec): return [0.0] * int(SR * sec)
def add(b, start, sec, f):
    i0 = int(start * SR)
    for i in range(int(sec * SR)):
        if i0 + i < len(b): b[i0 + i] += f(i / SR)
def bell(freq, decay=1.6):
    parts = [(1, 1), (2.0, .6), (2.76, .45), (5.4, .25), (8.93, .12)]
    return lambda t: sum(a * math.sin(2 * math.pi * freq * r * t) * math.exp(-t * decay * (1 + r / 4)) for r, a in parts) * min(1, t * 400)
def tone(freq, sec, kind='sine'):
    def f(t):
        env = min(1, t * 200) * min(1, (sec - t) * 60)
        x = math.sin(2 * math.pi * freq * t)
        if kind == 'square': x = (1 if x >= 0 else -1) * .5 + .5 * math.sin(2 * math.pi * freq * 3 * t) / 3
        return x * env
    return f
# Farm bell: two-strike bell pattern, 10 s
b = buf(10)
for k in range(5):
    add(b, k * 2.0, 1.9, bell(587))
    add(b, k * 2.0 + .45, 1.5, bell(587 * 0.75))
write('farm_bell', b)
# Chime: rising C-E-G-C, 10 s
b = buf(10)
notes = [523.25, 659.25, 783.99, 1046.5]
for k in range(4):
    for j, n in enumerate(notes):
        add(b, k * 2.5 + j * .3, 1.6, bell(n, 2.6))
write('chime', b)
# Alarm beep: 4 short beeps per second-and-a-bit, 8 s
b = buf(8)
for k in range(8):
    for j in range(4):
        add(b, k + j * .14, .09, tone(1760 if k % 2 else 1568, .09, 'square'))
write('alarm_beep', b)
# Morning: soft marimba arpeggio getting louder, 12 s
b = buf(12)
seq = [392, 494, 587, 784, 587, 494]
for k in range(4):
    for j, n in enumerate(seq):
        gain = .35 + .65 * (k * 6 + j) / 23
        f0 = bell(n, 4.5)
        add(b, k * 3 + j * .25, 1.2, lambda t, f0=f0, g=gain: f0(t) * g)
write('morning', b)
