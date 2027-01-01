import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Alert,
  AppState,
  Keyboard,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import * as Auth from 'expo-local-authentication';
import * as Capture from 'expo-screen-capture';
import { BlurView } from 'expo-blur';
import { Download, Fingerprint, LockKeyhole, ShieldCheck } from 'lucide-react-native';
import type { Dao } from './db/dao';
import { exportDiary } from './files';
import type { Format } from './markdown';
import { green, Header, ink, muted, paper, s, Tap } from './ui';
import { CloudSettings } from './CloudSettings';

export function Privacy({ dao, children }: { dao: Dao; children: ReactNode }) {
  const [hidden, setHidden] = useState(AppState.currentState !== 'active');
  const [locked, setLocked] = useState(() => dao.locked());
  const [busy, setBusy] = useState(false);
  const generation = useRef(0);
  useEffect(() => {
    if (Platform.OS === 'ios') {
      void Capture.enableAppSwitcherProtectionAsync(1).catch(() =>
        Alert.alert('系统预览保护不可用', '应用仍会在切换至后台时遮挡日记。'),
      );
    }
    const sub = AppState.addEventListener('change', (state) => {
      setHidden(state !== 'active');
      if (state === 'background') {
        Keyboard.dismiss();
        generation.current++;
        if (dao.locked()) setLocked(true);
      }
    });
    return () => {
      sub.remove();
      if (Platform.OS === 'ios') {
        void Capture.disableAppSwitcherProtectionAsync().catch(() => {});
      }
    };
  }, [dao]);
  async function unlock() {
    const attempt = generation.current;
    setBusy(true);
    try {
      const result = await Auth.authenticateAsync({
        promptMessage: '解锁 DayMark',
        cancelLabel: '取消',
        fallbackLabel: '使用设备密码',
      });
      if (result.success && generation.current === attempt) setLocked(false);
    } catch {
      Alert.alert('无法验证身份', '请检查设备安全设置后重试。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={s.fill}>
      <View
        style={s.fill}
        accessibilityElementsHidden={hidden || locked}
        importantForAccessibility={hidden || locked ? 'no-hide-descendants' : 'auto'}
        pointerEvents={hidden || locked ? 'none' : 'auto'}
      >
        {children}
      </View>
      {locked && (
        <View style={[s.cover, s.center]}>
          <LockKeyhole color={green} size={36} />
          <Text style={s.title}>DayMark</Text>
          <Tap disabled={busy} style={s.primary} onPress={unlock}>
            <Fingerprint color="white" size={21} />
            <Text style={s.white}>验证身份并解锁</Text>
          </Tap>
        </View>
      )}
      {hidden && (
        <BlurView intensity={100} tint="light" style={StyleSheet.absoluteFill}>
          <View
            style={[
              s.fill,
              s.center,
              { backgroundColor: Platform.OS === 'ios' ? 'rgba(251,250,246,0.85)' : paper },
            ]}
          >
            <Text style={s.title}>DayMark</Text>
          </View>
        </BlurView>
      )}
    </View>
  );
}

export function Settings({ dao }: { dao: Dao }) {
  const [enabled, setEnabled] = useState(() => dao.locked());
  const [format, setFormat] = useState<Format>('YYYY-MM-DD');
  const [busy, setBusy] = useState(false);
  async function toggle() {
    setBusy(true);
    try {
      if (!enabled && (!(await Auth.hasHardwareAsync()) || !(await Auth.isEnrolledAsync()))) {
        Alert.alert('请先在系统中录入指纹或面容');
        return;
      }
      const result = await Auth.authenticateAsync({
        promptMessage: enabled ? '关闭应用锁' : '开启应用锁',
        cancelLabel: '取消',
      });
      if (result.success) {
        dao.setLocked(!enabled);
        setEnabled(!enabled);
      } else if (!['user_cancel', 'system_cancel', 'app_cancel'].includes(result.error)) {
        Alert.alert('未能验证身份', '请使用支持生物识别的设备和开发构建。');
      }
    } catch {
      Alert.alert('应用锁设置失败');
    } finally {
      setBusy(false);
    }
  }
  async function share() {
    setBusy(true);
    try {
      const entries = dao.all();
      if (!entries.length) return Alert.alert('还没有可导出的日记');
      await exportDiary(entries, format);
    } catch {
      Alert.alert('未能导出', '请检查照片是否完整，以及设备存储空间和分享功能。');
    } finally {
      setBusy(false);
    }
  }
  return (
    <View style={s.fill}>
      <Header title="设置" />
      <ScrollView
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
        contentContainerStyle={[s.block, { gap: 20 }]}
      >
        <CloudSettings />
        <View style={s.card}>
          <View style={s.between}>
            <View style={s.row}>
              <Fingerprint color={green} />
              <Text style={s.h2}>应用锁</Text>
            </View>
            <Switch
              accessibilityLabel="应用锁"
              disabled={busy}
              value={enabled}
              onValueChange={toggle}
              trackColor={{ true: green }}
            />
          </View>
          <Text style={s.sub}>开启后，启动和从后台返回时需验证身份。可按系统提示使用设备密码。</Text>
          <View style={s.row}>
            <ShieldCheck color={green} size={18} />
            <Text style={[s.action, { flexShrink: 1 }]}>可正常截图，切到后台时遮挡日记</Text>
          </View>
        </View>
        <View style={s.card}>
          <Text style={s.h2}>导出 Markdown</Text>
          <Text style={s.sub}>将全部日记和照片打包为 ZIP。导出的文件为明文，请妥善保管。</Text>
          <View style={[s.row, { flexWrap: 'wrap' }]}>
            {(['YYYY-MM-DD', 'MM-DD'] as const).map((f) => (
              <Tap key={f} style={[s.pill, format === f && s.chosen]} onPress={() => setFormat(f)}>
                <Text style={{ color: format === f ? 'white' : ink, fontWeight: '500' }}>{f}.md</Text>
              </Tap>
            ))}
          </View>
          <Text style={s.small}>
            {format === 'MM-DD'
              ? '同月同日合并为一个文件，按年份分段。'
              : '每个日期一个文件，按时间排列。'}
          </Text>
          <Tap style={s.primary} disabled={busy} onPress={share}>
            <Download size={18} color="white" />
            <Text style={s.white}>导出到文件或分享</Text>
          </Tap>
        </View>
        <Text style={{ color: muted, lineHeight: 21, fontSize: 13 }}>
          云同步使用端到端加密。本机数据库尚未启用 SQLCipher，卸载前请确认同步完成或导出日记。
        </Text>
      </ScrollView>
    </View>
  );
}
