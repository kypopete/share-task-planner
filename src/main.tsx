import { render } from 'preact';
import '@fontsource-variable/outfit';
import './styles.css';
import { installPressFeel } from './tactile';
import { App } from './app';

installPressFeel();
render(<App />, document.getElementById('root')!);
