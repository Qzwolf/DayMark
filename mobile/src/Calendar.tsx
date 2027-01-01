import { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { ChevronLeft, ChevronRight } from 'lucide-react-native';
import type { Dao } from './db/dao';
import { dateKey, monthGrid, parseDate, shift } from './dates';
import { green, Header, IconButton, ink, muted, s, sage, Tap } from './ui';

export function Calendar({
  dao,
  selected,
  choose,
  close,
}: {
  dao: Dao;
  selected: string;
  choose: (day: string) => void;
  close: () => void;
}) {
  const [month, setMonth] = useState(selected);
  const [jump, setJump] = useState(false);
  const [year, setYear] = useState(parseDate(selected).getFullYear());
  const d = parseDate(month);
  const dots = new Set(dao.days(d.getFullYear(), d.getMonth() + 1));
  const counts = dao.months();
  const years = [...new Set([year, ...counts.map((c) => c.year)])].sort((a, b) => b - a);
  const today = dateKey(new Date());
  function step(n: number) {
    if (jump) setYear((y) => Math.max(1000, Math.min(9999, y + n)));
    else setMonth(shift(month, 0, n));
  }
  return (
    <View style={s.cover}>
      <Header
        title="选择日期"
        back={close}
        right={
          <Tap onPress={() => choose(today)}>
            <Text style={s.action}>回到今天</Text>
          </Tap>
        }
      />
      <View style={[s.row, { padding: 18 }]}>
        {['日历', '年月篇数'].map((name, i) => (
          <Tap
            key={name}
            onPress={() => setJump(i === 1)}
            style={[s.pill, jump === (i === 1) && s.chosen]}
          >
            <Text style={{ color: jump === (i === 1) ? 'white' : ink }}>{name}</Text>
          </Tap>
        ))}
      </View>
      <ScrollView contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 48 }}>
        <View style={s.card}>
          <View style={s.between}>
            <IconButton icon={ChevronLeft} label="上一页" action={() => step(-1)} />
            <Tap
              onPress={() => {
                setYear(d.getFullYear());
                setJump(true);
              }}
            >
              <Text style={s.h2}>
                {jump ? year + ' 年' : d.getFullYear() + ' 年 ' + (d.getMonth() + 1) + ' 月'}
              </Text>
            </Tap>
            <IconButton icon={ChevronRight} label="下一页" action={() => step(1)} />
          </View>
          {jump ? (
            [year, ...years.filter((y) => y !== year)].map((y) => {
              const months = counts.filter((c) => c.year === y);
              return (
                <View key={y} style={{ gap: 12 }}>
                  <Text style={s.sub}>
                    {y} 年　·　{months.reduce((n, c) => n + c.count, 0)} 条
                  </Text>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                    {Array.from({ length: 12 }, (_, i) => {
                      const n = months.find((c) => c.month === i + 1)?.count ?? 0;
                      return (
                        <Tap
                          key={i}
                          style={{ width: '25%', padding: 3 }}
                          onPress={() => {
                            setMonth(dateKey(new Date(y, i, 1)));
                            setJump(false);
                          }}
                        >
                          <View
                            style={[
                              s.center,
                              {
                                paddingVertical: 10,
                                gap: 3,
                                borderRadius: 12,
                                backgroundColor: n ? sage : '#F6F7F4',
                              },
                            ]}
                          >
                            <Text style={s.action}>{i + 1} 月</Text>
                            <Text style={s.small}>{n} 条</Text>
                          </View>
                        </Tap>
                      );
                    })}
                  </View>
                </View>
              );
            })
          ) : (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
              {'一二三四五六日'.split('').map((x) => (
                <Text
                  key={x}
                  style={[s.sub, { width: '14.285%', textAlign: 'center', marginBottom: 10 }]}
                >
                  {x}
                </Text>
              ))}
              {monthGrid(month).map((day) => {
                const current = day.slice(0, 7) === month.slice(0, 7);
                const n = Number(day.slice(-2));
                const active = day === selected;
                return (
                  <Tap
                    key={day}
                    label={day}
                    onPress={() => choose(day)}
                    style={{ width: '14.285%', alignItems: 'center', paddingVertical: 4 }}
                  >
                    <View
                      style={[
                        s.center,
                        {
                          width: 36,
                          height: 40,
                          gap: 3,
                          borderRadius: 16,
                          backgroundColor: active ? green : day === today ? sage : 'transparent',
                        },
                      ]}
                    >
                      <Text
                        style={{ fontSize: 15, color: active ? 'white' : current ? ink : '#ADB8B0' }}
                      >
                        {n}
                      </Text>
                      <View
                        style={{
                          width: 5,
                          height: 5,
                          borderRadius: 3,
                          backgroundColor:
                            current && dots.has(n) ? (active ? 'white' : green) : 'transparent',
                        }}
                      />
                    </View>
                  </Tap>
                );
              })}
            </View>
          )}
        </View>
        <Text style={{ color: muted, textAlign: 'center', marginTop: 18 }}>
          {jump ? '选择月份查看日历' : '圆点表示当天有记录，可选择任意日期补写'}
        </Text>
      </ScrollView>
    </View>
  );
}
