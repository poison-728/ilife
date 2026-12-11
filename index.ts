import { registerRootComponent } from 'expo';

import App from './App';

// Expo 入口：registerRootComponent 会调用 AppRegistry.registerComponent('main', ...)，
// 并确保无论 App 被 Expo Go 还是原生构建启动，根组件都是同一个。
registerRootComponent(App);
