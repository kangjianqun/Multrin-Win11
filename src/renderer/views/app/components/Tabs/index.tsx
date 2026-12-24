import * as React from 'react';
import { observer } from 'mobx-react-lite';

import store from '~/renderer/views/app/store';
import Tab from '../Tab';

export const Tabs = observer(() => {
  return (
    <React.Fragment>
      {store.tabsStore.tabs.filter(item => !item.isHidden).map(item => (
        <Tab key={item.id} tab={item} />
      ))}
    </React.Fragment>
  );
});
