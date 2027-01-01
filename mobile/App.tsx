import { useEffect, useState } from 'react';
import { BackHandler, Keyboard, StatusBar, Text, View } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { BookOpen, Hash, Settings2 } from 'lucide-react-native';
import { openProfile } from './src/db';
import type { Dao } from './src/db/dao';
import { dateKey } from './src/dates';
import { DayEditor, type DayTarget } from './src/DayEditor';
import { Calendar } from './src/Calendar';
import { Collection, Home, Tags } from './src/Journal';
import { Privacy, Settings } from './src/Privacy';
import { green, line, muted, s, Tap } from './src/ui';
import { CloudProvider, useCloud } from './src/sync/context';

const tabs = [
  ['日记', BookOpen],
  ['栏目', Hash],
  ['设置', Settings2],
] as const;
type Panel = { name?: string };
function Journal({ dao }: { dao: Dao }) {
  const cloud = useCloud();
  const [tab, setTab] = useState(0);
  const [day, setDay] = useState(() => dateKey(new Date()));
  const [panel, setPanel] = useState<Panel>();
  const [editor, setEditor] = useState<DayTarget>();
  const [calendar, setCalendar] = useState(false);
  function edit(date: string, focusId?: string) {
    Keyboard.dismiss();
    setEditor({ day: date, focusId });
  }
  function add(withPhoto: boolean, date: string) {
    setEditor({ day: date, create: withPhoto ? 'photo' : 'text' });
  }
  function choose(date: string) {
    setCalendar(false);
    setDay(date);
    edit(date);
  }
  function finish(savedDay?: string) {
    Keyboard.dismiss();
    setEditor(undefined);
    if (savedDay) {
      if (!panel) setDay(savedDay);
      void cloud.retry();
    }
  }
  function showCalendar() {
    Keyboard.dismiss();
    setCalendar(true);
  }
  function tag(name: string) {
    Keyboard.dismiss();
    setPanel({ name });
  }
  useEffect(() => {
    if (editor) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (calendar) setCalendar(false);
      else if (panel) setPanel(undefined);
      else if (tab !== 0) setTab(0);
      else return false;
      return true;
    });
    return () => sub.remove();
  });
  return (
    <View style={s.page}>
      {panel ? (
        <Collection
          key={panel.name ?? ''}
          dao={dao}
          name={panel.name}
          editing={!!editor}
          back={() => setPanel(undefined)}
          edit={edit}
          tag={tag}
        />
      ) : (
        !editor && (
          <>
            {tab === 0 && (
              <Home
                key={day}
                dao={dao}
                settings={() => setTab(2)}
                day={day}
                select={setDay}
                calendar={showCalendar}
                search={() => setPanel({})}
                add={add}
                edit={edit}
                tag={tag}
              />
            )}
            {tab === 1 && <Tags dao={dao} tag={tag} />}
            {tab === 2 && <Settings dao={dao} />}
            <View style={[s.row, { borderTopWidth: 1, borderColor: line, paddingVertical: 6 }]}>
              {tabs.map(([name, Icon], i) => (
                <Tap
                  key={name}
                  style={[s.center, s.fill, { paddingVertical: 4, gap: 3 }]}
                  onPress={() => setTab(i)}
                >
                  <Icon
                    color={tab === i ? green : muted}
                    size={22}
                    strokeWidth={tab === i ? 2.3 : 1.7}
                  />
                  <Text style={[s.small, { color: tab === i ? green : muted }]}>{name}</Text>
                </Tap>
              ))}
            </View>
          </>
        )
      )}
      {editor && <DayEditor dao={dao} target={editor} finish={finish} />}
      {calendar && (
        <Calendar dao={dao} selected={day} choose={choose} close={() => setCalendar(false)} />
      )}
    </View>
  );
}

export default function App() {
  const [dao] = useState(() => openProfile());
  return (
    <SafeAreaProvider>
      <StatusBar barStyle="dark-content" />
      <SafeAreaView style={s.page}>
        <Privacy dao={dao}>
          <CloudProvider dao={dao}>
            <Journal dao={dao} />
          </CloudProvider>
        </Privacy>
      </SafeAreaView>
    </SafeAreaProvider>
  );
}
