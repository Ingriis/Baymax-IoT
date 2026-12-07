import { CONFIG } from './config.js';
import { createAudioManager } from './audio-manager.js?v=signal-1';
import { bindVoiceControls, renderControlState } from './ui.js?v=sin-token';

renderControlState(CONFIG.initialControlState);
bindVoiceControls(createAudioManager, CONFIG);
