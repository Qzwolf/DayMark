import { useState } from 'react';
import { Alert, FlatList, Image, Text, TextInput, View } from 'react-native';
import {
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ImagePlus,
  Plus,
  Search,
} from 'lucide-react-native';
import type { Dao, Entry } from './db/dao';
import { inlineTags } from './tags';
import { dateKey, ordinal, parseDate, shift } from './dates';
import { photo } from './files';
import { SyncBadge } from './sync/context';
import {
  Empty,
  gold,
  green,
  Header,
  IconButton,
  ink,
  line,
  muted,
  s,
  sage,
  Tap,
  Years,
} from './ui';

type Actions = { edit: (date: string, focusId?: string) => void; tag: (name: string) => void };
function DiaryText({ content, tag }: { content: string; tag: Actions['tag'] }) {
  const parts = [];
  let offset = 0;
  for (const { start, end, name } of inlineTags(content)) {
    parts.push(content.slice(offset, start));
    parts.push(
      <Text
        key={start}
        style={{ color: green, fontWeight: '600' }}
        onPress={(event) => {
          event.stopPropagation();
          tag(name);
        }}
      >
        {content.slice(start, end)}
      </Text>,
    );
    offset = end;
  }
  return (
    <Text style={s.body}>
      {parts}
      {content.slice(offset)}
    </Text>
  );
}

function Timeline({ items, edit, tag, empty }: Actions & { items: Entry[]; empty: string }) {
  return (
    <FlatList
      style={s.fill}
      data={items}
      keyExtractor={(d) => d.id}
      contentContainerStyle={{ paddingHorizontal: 22, paddingBottom: 24 }}
      keyboardShouldPersistTaps="handled"
      ListEmptyComponent={<Empty title={empty} />}
      renderItem={({ item: d, index }) => {
        return (
          <View>
            {items[index - 1]?.diary_date !== d.diary_date && (
              <Tap
                label={`编辑 ${d.diary_date} 的全部记录`}
                onPress={() => edit(d.diary_date)}
                style={[s.between, { marginTop: 6, minHeight: 44 }]}
              >
                <Text style={[s.sub, { fontWeight: '600' }]}>{d.diary_date}</Text>
                <View style={[s.row, { gap: 3 }]}>
                  <Text style={[s.small, { color: green }]}>编辑当天</Text>
                  <ChevronRight size={15} color={green} />
                </View>
              </Tap>
            )}
            <View style={{ flexDirection: 'row' }}>
              <Tap onPress={() => edit(d.diary_date, d.id)} style={{ width: 57, paddingTop: 14 }}>
                <Text style={{ color: green, fontWeight: '600', fontVariant: ['tabular-nums'] }}>
                  {d.diary_time}
                </Text>
              </Tap>
              <View style={{ width: 14, borderLeftWidth: 1, borderColor: line }}>
                <View
                  style={{
                    marginLeft: -4.5,
                    marginTop: 19,
                    width: 8,
                    height: 8,
                    borderRadius: 4,
                    backgroundColor: '#83AE96',
                  }}
                />
              </View>
              <Tap
                onPress={() => edit(d.diary_date, d.id)}
                style={[s.fill, s.divider, { paddingVertical: 10, paddingBottom: 18, gap: 8 }]}
              >
                {!!d.content && <DiaryText content={d.content} tag={tag} />}
                {!!d.media.length && (
                  <View style={[s.row, { flexWrap: 'wrap', gap: 6 }]}>
                    {d.media.map((m) => (
                      <Image key={m.id} source={{ uri: photo(m).uri }} style={s.thumb} />
                    ))}
                  </View>
                )}
                {!!(d.weather || d.location) && (
                  <Text style={s.sub}>{[d.weather, d.location].filter(Boolean).join(' · ')}</Text>
                )}
              </Tap>
            </View>
          </View>
        );
      }}
    />
  );
}

export function Home({
  dao,
  settings,
  day,
  select,
  calendar,
  search,
  add,
  edit,
  tag,
}: Actions & {
  dao: Dao;
  settings: () => void;
  day: string;
  select: (key: string) => void;
  calendar: () => void;
  search: () => void;
  add: (withPhoto: boolean, date: string) => void;
}) {
  const d = parseDate(day);
  const records = dao.onThisDay(d.getMonth() + 1, d.getDate());
  const years = [...new Set([d.getFullYear(), ...records.map((r) => r.diary_year)])].sort(
    (a, b) => b - a,
  );
  const [year, setYear] = useState<number>();
  const today = dateKey(new Date());
  const target = year ? year + day.slice(4) : day;
  return (
    <View style={s.fill}>
      <View style={s.top}>
        <View>
          <View style={[s.row, { gap: 7 }]}>
            <View style={{ backgroundColor: gold, width: 10, height: 10, borderRadius: 5 }} />
            <Text style={{ fontSize: 20, color: ink, fontWeight: '800', letterSpacing: 0.2 }}>
              DayMark
            </Text>
          </View>
          <SyncBadge settings={settings} />
        </View>
        <View style={s.row}>
          {day !== today && (
            <Tap onPress={() => select(today)}>
              <Text style={s.action}>今天</Text>
            </Tap>
          )}
          <IconButton icon={Search} label="搜索日记" action={search} />
          <IconButton icon={CalendarDays} label="打开日历" action={calendar} filled />
        </View>
      </View>
      <View style={[s.between, s.block, { paddingTop: 4, paddingBottom: 16 }]}>
        <Tap onPress={calendar}>
          <View style={s.row}>
            <Text style={{ fontSize: 46, fontWeight: '600', letterSpacing: -1.6, color: ink }}>
              {day.slice(5)}
            </Text>
            <ChevronDown color={muted} size={19} />
          </View>
          <Text style={s.sub}>
            {d.getFullYear()} 年 · 星期{'日一二三四五六'[d.getDay()]} · 第 {ordinal(day)} 天
          </Text>
        </Tap>
        <View style={s.row}>
          <IconButton
            icon={ChevronLeft}
            label="前一天"
            filled
            action={() => select(shift(day, -1))}
          />
          <IconButton
            icon={ChevronRight}
            label="后一天"
            filled
            action={() => select(shift(day, 1))}
          />
        </View>
      </View>
      <View style={[s.between, { marginHorizontal: 22, marginTop: 9 }]}>
        <Text style={s.h2}>往年今日</Text>
        <Text style={s.small}>
          {records.filter((r) => !year || year === r.diary_year).length} 条记录
        </Text>
      </View>
      <Years years={years} value={year} onChange={setYear} />
      <Timeline
        key={year ?? 'all'}
        items={records.filter((r) => !year || r.diary_year === year)}
        edit={edit}
        tag={tag}
        empty="这一天，留一笔吧"
      />
      <View style={[s.row, s.block, { paddingVertical: 12 }]}>
        <Tap style={[s.fill, s.primary]} onPress={() => add(false, target)}>
          <Plus size={21} color="white" />
          <Text style={s.white}>写一条 · {target === today ? '今天' : target}</Text>
        </Tap>
        <Tap
          label="从相册添加一条"
          onPress={() => add(true, target)}
          style={[s.icon, { width: 48, height: 48, borderRadius: 24, backgroundColor: sage }]}
        >
          <ImagePlus color={green} size={22} />
        </Tap>
      </View>
    </View>
  );
}

export function Tags({ dao, tag }: { dao: Dao; tag: (name: string) => void }) {
  const [refreshing, setRefreshing] = useState(false);
  const tags = dao.tags();
  function refresh() {
    setRefreshing(true);
    requestAnimationFrame(() => {
      try {
        dao.rebuildTags();
      } catch {
        Alert.alert('栏目刷新失败', '请检查设备存储空间，原有日记已保留。');
      } finally {
        setRefreshing(false);
      }
    });
  }
  return (
    <View style={s.fill}>
      <Header title="栏目" right={<Text style={s.sub}>{tags.length} 个标签</Text>} />
      <FlatList
        style={s.fill}
        data={tags}
        refreshing={refreshing}
        onRefresh={refresh}
        keyExtractor={(t) => t.name}
        contentContainerStyle={s.block}
        ListEmptyComponent={
          <Empty
            title="还没有栏目"
            caption="在日记里写「今天吃火锅 #美食」，保存后就会出现美食栏目。也可以下拉重新整理。"
          />
        }
        renderItem={({ item, index }) => (
          <Tap onPress={() => tag(item.name)} style={[s.row, s.divider, { paddingVertical: 16 }]}>
            <View style={[s.icon, { backgroundColor: [sage, '#F9EBD8', '#E6EDF6'][index % 3] }]}>
              <Text style={{ fontSize: 22, color: ink }}>#</Text>
            </View>
            <Text style={[s.h2, s.fill]}>{item.name}</Text>
            <Text style={s.sub}>{item.count} 条</Text>
            <ChevronRight color={muted} size={16} />
          </Tap>
        )}
      />
    </View>
  );
}

export function Collection({
  dao,
  name,
  back,
  edit,
  tag,
  editing,
}: Actions & { dao: Dao; name?: string; back: () => void; editing: boolean }) {
  const [year, setYear] = useState<number>();
  const [query, setQuery] = useState('');
  if (editing) return null;
  const all = name ? dao.byTag(name) : query.trim() ? dao.search(query) : [];
  const years = [...new Set(all.map((d) => d.diary_year))];
  const selected = year && years.includes(year) ? year : undefined;
  const items = all.filter((r) => !selected || r.diary_year === selected);
  return (
    <View style={s.page}>
      <Header title={name ? '#' + name : '搜索日记'} back={back} />
      {name ? (
        <>
          <Text style={[s.sub, { marginHorizontal: 22 }]}>
            {new Set(items.map((r) => r.diary_date)).size} 天 ·{' '}
            {new Set(items.map((r) => r.diary_year)).size} 年 · {items.length} 条
          </Text>
          <Years value={selected} years={years} onChange={setYear} />
        </>
      ) : (
        <TextInput
          style={[s.body, { margin: 18, padding: 12, backgroundColor: sage, borderRadius: 14 }]}
          value={query}
          onChangeText={setQuery}
          autoFocus={!query}
          placeholder="搜索正文或 #标签"
          placeholderTextColor={muted}
        />
      )}
      <Timeline
        key={year ?? 'all'}
        items={items}
        edit={edit}
        tag={tag}
        empty={name || query.trim() ? '没有匹配的记录' : '输入关键词，查找本机日记'}
      />
    </View>
  );
}
