import { CONFIG } from './config.js';
import { createAudioManager } from './audio-manager.js?v=conversacion-1';
import { bindVoiceControls, renderControlState } from './ui.js?v=modo-1';

renderControlState(CONFIG.initialControlState);
bindVoiceControls(createAudioManager, CONFIG);
