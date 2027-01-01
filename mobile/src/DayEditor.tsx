import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert,
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  type ScrollViewInstance,
  Text,
  ToastAndroid,
  View,
} from 'react-native';
import { randomUUID } from 'expo-crypto';
import { Plus } from 'lucide-react-native';
import { Calendar } from './Calendar';
import { DayRecord, type RowPatch } from './DayRecord';
import { dayChanges, insertRow, loadDay } from './dayDrafts';
import { DeleteConflict, type Dao, type Media } from './db/dao';
import { discard, pickPhoto } from './files';
import { Header, line, s, Tap } from './ui';

export type DayTarget = { day: string; focusId?: string; create?: 'text' | 'photo' };

export function DayEditor({
  dao,
  target,
  finish,
}: {
  dao: Dao;
  target: DayTarget;
  finish: (savedDay?: string) => void;
}) {
  const { day } = target;
  const [rows, setRows] = useState(() => {
    const existing = loadDay(dao, day);
    return target.create || !existing.length ? insertRow(existing, day, randomUUID()) : existing;
  });
  const [active, setActive] = useState(() => target.focusId ?? rows.find((r) => !r.original)?.id);
  const [moving, setMoving] = useState<string>();
  const [busy, setBusy] = useState(target.create === 'photo');
  const [initialPhoto] = useState(() => (target.create === 'photo' ? active : undefined));
  const added = useRef<Media[]>([]);
  const picking = useRef(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const positions = useRef(new Map<string, number>());
  const jump = useRef(active);
  const { changes, problem } = dayChanges(rows);
  const changed = !!problem || changes.length > 0;
  const deleting = rows.filter((row) => row.original && row.removed).length;
  const selected = rows.find((row) => row.id === moving);

  const reveal = useCallback((id: string) => {
    const y = positions.current.get(id);
    if (y !== undefined) scroll.current?.scrollTo({ y: Math.max(0, y - 10), animated: false });
  }, []);
  const position = useCallback(
    (id: string, y: number) => {
      positions.current.set(id, y);
      if (jump.current === id) {
        jump.current = undefined;
        requestAnimationFrame(() => reveal(id));
      }
    },
    [reveal],
  );
  const change = useCallback((id: string, patch: RowPatch) => {
    if (patch.removed) Keyboard.dismiss();
    setRows((current) => current.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  }, []);
  const move = useCallback((id: string) => {
    Keyboard.dismiss();
    setMoving(id);
  }, []);
  const pick = useCallback(async (id: string) => {
    if (picking.current) return;
    picking.current = true;
    Keyboard.dismiss();
    setBusy(true);
    try {
      const media = await pickPhoto();
      if (media) {
        added.current.push(media);
        setRows((current) =>
          current.map((row) => (row.id === id ? { ...row, media: [...row.media, media] } : row)),
        );
      }
    } catch {
      Alert.alert('无法添加图片', '请确认照片可访问并重试。');
    } finally {
      picking.current = false;
      setBusy(false);
    }
  }, []);
  useEffect(() => {
    if (initialPhoto) void pick(initialPhoto);
  }, [initialPhoto, pick]);

  function add() {
    const id = randomUUID();
    const now = new Date();
    jump.current = id;
    setActive(id);
    setRows((current) => insertRow(current, day, id, now));
  }
  function leave(savedDay?: string) {
    const candidates = [...added.current];
    if (savedDay) {
      for (const row of rows) {
        if (row.original && row.original.media !== row.media)
          candidates.push(...row.original.media);
      }
    }
    // A conflict copy or a tombstone can still reference the same local file.
    discard(candidates.filter((m) => !dao.referenced(m.local_path)));
    finish(savedDay);
  }
  function close() {
    if (busy) return;
    if (!changed) return leave();
    Alert.alert('放弃这一天未保存的修改？', '所有时间的修改都会一起放弃。', [
      { text: '继续编辑', style: 'cancel' },
      { text: '放弃', style: 'destructive', onPress: () => leave() },
    ]);
  }
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (moving) setMoving(undefined);
      else close();
      return true;
    });
    return () => sub.remove();
  });

  function commit() {
    let conflicts: number;
    try {
      conflicts = dao.saveChanges(changes);
    } catch (error) {
      if (error instanceof DeleteConflict) {
        reveal(error.id);
        const time = rows.find((row) => row.id === error.id)?.diary_time;
        Alert.alert('未保存任何修改', `${time} 的记录已更新，请撤销这条删除后再保存。`);
      } else {
        Alert.alert('保存失败', '本次修改仍在页面上，请检查设备存储空间后重试。');
      }
      return;
    }
    const first = changes[0];
    const single = changes.length === 1 && first && 'draft' in first ? first.draft : undefined;
    if (conflicts) {
      Alert.alert(
        '已保留两个版本',
        `${conflicts} 条记录在编辑时已更新，你的修改已另存为「[同步冲突]」。`,
      );
    } else if (Platform.OS === 'android') {
      const count = single && dao.tagCount(single.id);
      ToastAndroid.show(
        count ? `已保存，归入 ${count} 个栏目` : `已保存 ${changes.length} 条修改`,
        ToastAndroid.SHORT,
      );
    }
    leave(single?.diary_date ?? day);
  }
  function save() {
    if (busy || !changed) return;
    if (problem) {
      reveal(problem.id);
      Alert.alert('请检查这条记录', problem.message);
    } else if (deleting) {
      Alert.alert(`确认删除 ${deleting} 条记录？`, '其余修改会一起保存。', [
        { text: '取消', style: 'cancel' },
        { text: '删除并保存', style: 'destructive', onPress: commit },
      ]);
    } else commit();
  }
  return (
    <View style={s.page}>
      <KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Header
          title={day}
          back={close}
          right={
            <Tap
              style={[s.primary, { paddingHorizontal: 16 }]}
              onPress={save}
              disabled={busy || !changed}
            >
              <Text style={s.white}>全部保存</Text>
            </Tap>
          }
        />
        <ScrollView
          ref={scroll}
          style={s.fill}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          contentContainerStyle={{
            paddingHorizontal: 16,
            paddingTop: 8,
            paddingBottom: 24,
            gap: 12,
          }}
        >
          {rows.map((row) => (
            <DayRecord
              key={row.id}
              dao={dao}
              day={day}
              row={row}
              active={active === row.id}
              busy={busy}
              focus={setActive}
              position={position}
              change={change}
              pick={pick}
              move={move}
            />
          ))}
        </ScrollView>
        <View
          style={[
            s.between,
            s.block,
            { borderTopWidth: 1, borderColor: line, paddingVertical: 10 },
          ]}
        >
          <Text style={s.sub}>
            {busy ? '处理照片中…' : `共 ${rows.filter((row) => !row.removed).length} 条`}
            {!!deleting && ` · 待删除 ${deleting} 条`}
          </Text>
          <Tap style={s.primary} onPress={add} disabled={busy}>
            <Plus size={19} color="white" />
            <Text style={s.white}>再写一条</Text>
          </Tap>
        </View>
      </KeyboardAvoidingView>
      {selected && (
        <Calendar
          dao={dao}
          selected={selected.diary_date}
          choose={(date) => {
            change(selected.id, { diary_date: date });
            setMoving(undefined);
          }}
          close={() => setMoving(undefined)}
        />
      )}
    </View>
  );
}
