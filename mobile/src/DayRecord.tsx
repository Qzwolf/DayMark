import { memo, useMemo } from 'react';
import { Image, ScrollView, Text, TextInput, View } from 'react-native';
import { CalendarDays, Clock3, Hash, ImagePlus, Trash2, X } from 'lucide-react-native';
import type { Dao } from './db/dao';
import type { DayRow } from './dayDrafts';
import { photo } from './files';
import { appendTag, tagName, tagsOf } from './tags';
import { gold, green, ink, muted, s, sage, Tap } from './ui';

export type RowPatch = Partial<
  Pick<DayRow, 'content' | 'media' | 'diary_date' | 'tagInput' | 'removed'>
>;

type Props = {
  dao: Dao;
  day: string;
  row: DayRow;
  active: boolean;
  busy: boolean;
  focus: (id: string) => void;
  position: (id: string, y: number) => void;
  change: (id: string, patch: RowPatch) => void;
  pick: (id: string) => void;
  move: (id: string) => void;
};

export const DayRecord = memo(function DayRecord({
  dao,
  day,
  row,
  active,
  busy,
  focus,
  position,
  change,
  pick,
  move,
}: Props) {
  const { id, diary_time: time, tagInput } = row;
  const tags = useMemo(() => tagsOf(row.content), [row.content]);
  const adding = tagInput !== undefined;
  const options = useMemo(() => (adding ? dao.tags() : []), [dao, adding]);
  const pending = tagName(tagInput ?? '');
  const suggestions = options
    .filter(({ name }) => !tags.includes(name) && (!pending || name.includes(pending)))
    .slice(0, 8);
  function addTag(name: string) {
    change(id, { content: appendTag(row.content, name), tagInput: undefined });
  }
  return (
    <View
      onLayout={(event) => position(id, event.nativeEvent.layout.y)}
      style={[
        s.card,
        { paddingHorizontal: 14, paddingTop: 6, paddingBottom: 12, gap: 6, borderRadius: 16 },
        active && !row.removed && { borderColor: '#72A992' },
      ]}
    >
      <View style={s.between}>
        <View style={[s.row, { gap: 6 }]}>
          <Clock3 size={16} color={green} />
          <Text style={[s.action, { fontVariant: ['tabular-nums'] }]}>{time}</Text>
        </View>
        {row.removed ? (
          <View style={s.row}>
            <Text style={s.sub}>{row.original ? '保存后删除' : '已取消新增'}</Text>
            <Tap onPress={() => change(id, { removed: false })} style={{ padding: 10 }}>
              <Text style={s.action}>撤销</Text>
            </Tap>
          </View>
        ) : (
          <View style={[s.row, { gap: 0 }]}>
            <Tap label={time + ' 添加照片'} disabled={busy} onPress={() => pick(id)} style={s.icon}>
              <ImagePlus size={20} color={green} />
            </Tap>
            <Tap
              label={time + ' 添加标签'}
              onPress={() => change(id, { tagInput: tagInput ?? '' })}
              style={[s.row, { gap: 1, paddingHorizontal: 6, minHeight: 40 }]}
            >
              <Hash size={17} color={green} />
              <Text style={[s.small, { color: green }]}>标签</Text>
            </Tap>
            <Tap label={time + ' 改期'} disabled={busy} onPress={() => move(id)} style={s.icon}>
              <CalendarDays size={19} color={green} />
            </Tap>
            <Tap
              label={time + ' 删除记录'}
              disabled={busy}
              onPress={() => change(id, { removed: true })}
              style={s.icon}
            >
              <Trash2 size={18} color={muted} />
            </Tap>
          </View>
        )}
      </View>
      {row.removed ? (
        <Text style={s.sub} numberOfLines={1}>
          {row.content.trim() || (row.media.length ? `${row.media.length} 张照片` : '空白记录')}
        </Text>
      ) : (
        <>
          {row.diary_date !== day && (
            <View style={s.between}>
              <Text style={[s.sub, { color: gold }]}>保存后移至 {row.diary_date}</Text>
              <Tap onPress={() => change(id, { diary_date: day })} style={{ padding: 6 }}>
                <Text style={s.action}>撤销改期</Text>
              </Tap>
            </View>
          )}
          <TextInput
            accessibilityLabel={time + ' 记录正文'}
            multiline
            scrollEnabled={false}
            autoFocus={!row.original && active && !busy}
            onFocus={() => focus(id)}
            style={[s.body, { fontSize: 17, minHeight: 46, padding: 0, textAlignVertical: 'top' }]}
            value={row.content}
            onChangeText={(content) => change(id, { content })}
            placeholder="记下这一刻…"
            placeholderTextColor={muted}
          />
          {!!row.media.length && (
            <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
              {row.media.map((m) => (
                <View key={m.id}>
                  <Image source={{ uri: photo(m).uri }} style={s.thumb} />
                  <Tap
                    label={time + ' 移除照片'}
                    disabled={busy}
                    style={[
                      s.icon,
                      {
                        position: 'absolute',
                        right: 3,
                        top: 3,
                        backgroundColor: ink,
                        width: 28,
                        height: 28,
                      },
                    ]}
                    onPress={() =>
                      change(id, { media: row.media.filter((item) => item.id !== m.id) })
                    }
                  >
                    <X color="white" size={16} />
                  </Tap>
                </View>
              ))}
            </View>
          )}
          {!!(row.weather || row.location) && (
            <Text style={s.sub}>{[row.weather, row.location].filter(Boolean).join(' · ')}</Text>
          )}
          {!!tags.length && (
            <View style={s.row}>
              <Text style={s.sub}>保存后归入</Text>
              <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
              >
                {tags.map((name) => (
                  <Text key={name} style={[s.action, { marginRight: 12 }]}>
                    #{name}
                  </Text>
                ))}
              </ScrollView>
            </View>
          )}
          {adding && (
            <>
              <View style={s.row}>
                <TextInput
                  autoFocus
                  accessibilityLabel={time + ' 标签名称'}
                  value={tagInput}
                  onFocus={() => focus(id)}
                  onChangeText={(value) => change(id, { tagInput: value })}
                  style={[s.fill, s.body, { backgroundColor: sage, padding: 9, borderRadius: 12 }]}
                  placeholder="输入标签名，如美食"
                  placeholderTextColor={muted}
                  returnKeyType="done"
                  onSubmitEditing={() => pending && addTag(pending)}
                />
                <Tap
                  disabled={!pending}
                  onPress={() => pending && addTag(pending)}
                  style={{ padding: 6 }}
                >
                  <Text style={s.action}>添加</Text>
                </Tap>
                <Tap onPress={() => change(id, { tagInput: undefined })} style={{ padding: 6 }}>
                  <Text style={s.sub}>取消</Text>
                </Tap>
              </View>
              {!!suggestions.length && (
                <ScrollView
                  horizontal
                  keyboardShouldPersistTaps="handled"
                  showsHorizontalScrollIndicator={false}
                >
                  {suggestions.map(({ name }) => (
                    <Tap
                      key={name}
                      style={[s.pill, { marginRight: 8 }]}
                      onPress={() => addTag(name)}
                    >
                      <Text style={s.action} numberOfLines={1}>
                        #{name}
                      </Text>
                    </Tap>
                  ))}
                </ScrollView>
              )}
            </>
          )}
        </>
      )}
    </View>
  );
});
