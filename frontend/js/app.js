import { CONFIG } from './config.js';
import { createAudioManager } from './audio-manager.js';
import { bindVoiceControls, renderControlState } from './ui.js';

renderControlState(CONFIG.initialControlState);
bindVoiceControls(createAudioManager, CONFIG);
