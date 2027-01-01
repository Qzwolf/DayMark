import type { ReactNode } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import { ChevronLeft, type LucideIcon } from 'lucide-react-native';

export const ink = '#203E37',
  muted = '#697E76',
  green = '#126C55',
  sage = '#E5F1E9';
export const paper = '#FBFAF6',
  line = '#E5E9E2',
  gold = '#C47138';
export const s = StyleSheet.create({
  fill: { flex: 1 },
  page: { flex: 1, backgroundColor: paper },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  between: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  top: {
    paddingHorizontal: 20,
    minHeight: 62,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: { fontSize: 25, color: ink, fontWeight: '700', letterSpacing: 0.4 },
  h2: { fontSize: 17, color: ink, fontWeight: '600' },
  body: { color: ink, fontSize: 16, lineHeight: 26 },
  sub: { fontSize: 13, color: muted, lineHeight: 20 },
  small: { fontSize: 12, color: muted, fontWeight: '500' },
  action: { color: green, fontSize: 15, fontWeight: '600' },
  block: { paddingHorizontal: 22, paddingVertical: 14 },
  divider: { borderBottomColor: line, borderBottomWidth: StyleSheet.hairlineWidth },
  icon: { alignItems: 'center', justifyContent: 'center', width: 40, height: 40, borderRadius: 20 },
  card: {
    backgroundColor: 'white',
    borderWidth: 1,
    borderColor: line,
    borderRadius: 20,
    padding: 18,
    gap: 12,
  },
  primary: {
    borderRadius: 24,
    backgroundColor: green,
    paddingHorizontal: 22,
    paddingVertical: 13,
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    gap: 7,
  },
  white: { color: 'white', fontWeight: '600', fontSize: 15 },
  pill: {
    borderRadius: 22,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderWidth: 1,
    borderColor: line,
    backgroundColor: 'white',
  },
  chosen: { backgroundColor: green, borderColor: green },
  center: { alignItems: 'center', justifyContent: 'center', gap: 12 },
  thumb: { width: 84, height: 84, borderRadius: 13, backgroundColor: sage },
  cover: { ...StyleSheet.absoluteFill, backgroundColor: paper },
});

export function Tap({
  children,
  onPress,
  label,
  style,
  disabled,
}: {
  children: ReactNode;
  onPress: () => void;
  label?: string;
  style?: StyleProp<ViewStyle>;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [style, { opacity: disabled ? 0.38 : pressed ? 0.6 : 1 }]}
    >
      {children}
    </Pressable>
  );
}
export function IconButton({
  icon: Icon,
  label,
  action,
  filled = false,
}: {
  icon: LucideIcon;
  label: string;
  action: () => void;
  filled?: boolean;
}) {
  return (
    <Tap label={label} onPress={action} style={[s.icon, filled && { backgroundColor: sage }]}>
      <Icon color={ink} size={21} strokeWidth={1.8} />
    </Tap>
  );
}
export function Header({ title, back, right }: { title: string; back?: () => void; right?: ReactNode }) {
  return (
    <View style={s.top}>
      <View style={[s.row, { flexShrink: 1, gap: 4 }]}>
        {back && <IconButton icon={ChevronLeft} label="返回" action={back} />}
        <Text numberOfLines={1} style={[back ? s.h2 : s.title, { flexShrink: 1 }]}>
          {title}
        </Text>
      </View>
      {right}
    </View>
  );
}
export function Years({
  years,
  value,
  onChange,
}: {
  years: number[];
  value?: number;
  onChange: (year?: number) => void;
}) {
  return (
    <View>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        contentContainerStyle={{ paddingHorizontal: 22, paddingVertical: 10, gap: 8 }}
      >
        {[undefined, ...years].map((y) => (
          <Tap key={y ?? 'all'} onPress={() => onChange(y)} style={[s.pill, y === value && s.chosen]}>
            <Text style={{ fontSize: 14, fontWeight: '600', color: y === value ? 'white' : muted }}>
              {y ?? '全部'}
            </Text>
          </Tap>
        ))}
      </ScrollView>
    </View>
  );
}
export function Empty({ title, caption }: { title: string; caption?: string }) {
  return (
    <View style={[s.center, { paddingVertical: 36, paddingHorizontal: 20, gap: 7 }]}>
      <Svg width={164} height={112} viewBox="0 0 164 112">
        <Circle cx={79} cy={57} r={50} fill="#EEF3E9" />
        <Circle cx={117} cy={26} r={13} fill="#F2BC84" />
        <Path d="M12 88 Q50 46 88 77 T152 81 L151 92 H12Z" fill="#D7E8D9" />
        <Path d="M34 36 Q58 28 81 40 Q103 28 128 36 V89 Q102 82 81 94 Q58 82 34 89Z" fill={green} />
        <Path
          d="M38 31 Q59 25 81 36 Q105 25 124 31 V84 Q102 78 81 89 Q58 78 38 84Z"
          stroke={ink}
          strokeWidth={1.6}
          fill="#FFFEF9"
        />
        <Path
          d="M81 36 V89 M48 45 Q60 42 72 48 M48 55 Q60 52 72 58 M48 65 Q56 63 64 66"
          stroke="#9DB7A6"
          strokeLinecap="round"
          fill="none"
          strokeWidth={1.6}
        />
        <Path
          d="M92 74 Q104 62 109 41 M100 62 Q87 61 94 47 Q103 51 100 62 M104 56 Q120 55 117 43 Q107 44 104 56"
          stroke={green}
          fill="#6DA287"
          strokeWidth={1.5}
        />
        <Rect x={69} y={31} width={5} height={22} rx={1} fill="#E5A05E" />
      </Svg>
      <Text style={s.h2}>{title}</Text>
      {caption && <Text style={s.sub}>{caption}</Text>}
    </View>
  );
}
