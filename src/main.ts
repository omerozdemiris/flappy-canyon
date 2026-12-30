import './game/styles.css';
import { FlappyCanyonEngine } from './game/engine';

const app = document.getElementById('app');
if (!app) {
  throw new Error('Root #app element not found');
}

const engine = new FlappyCanyonEngine(app);

// Clean teardown during Vite HMR
if (import.meta.hot) {
  import.meta.hot.dispose(() => {
    engine.dispose();
  });
}
