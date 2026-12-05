import { CONFIG } from './config.js';
import { createAudioManager } from './audio-manager.js';
import { bindViews } from './navigation.js';
import { bindVoiceControls, renderControlState } from './ui.js?v=viewport-1';

renderControlState(CONFIG.initialControlState);
bindVoiceControls(createAudioManager, CONFIG, bindViews());
