import { desktop } from '~/renderer/desktop';
const operate = (operation: 'close' | 'minimize' | 'maximize') => {
  desktop.request({ action: 'window', operation }).catch(error => window.alert(error.message));
};
export const closeWindow = () => operate('close');
export const minimizeWindow = () => operate('minimize');
export const maximizeWindow = () => operate('maximize');
