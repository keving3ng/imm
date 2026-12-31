import { useEffect, useState } from 'react';

const ON = 'on';

export function useSavedSwitch(name: string) {
  const [isOn, setIsOn] = useState(() => localStorage.getItem(name) === ON);
  useEffect(() => localStorage.setItem(name, isOn ? ON : 'off'), [name, isOn]);
  return { isOn, toggle: () => setIsOn((current) => !current) };
}
