import { CONFIG } from './config.js';
import { createAudioManager } from './audio-manager.js';
import { bindVoiceControls, renderControlState } from './ui.js?v=consola-1';

renderControlState(CONFIG.initialControlState);
bindVoiceControls(createAudioManager, CONFIG);
