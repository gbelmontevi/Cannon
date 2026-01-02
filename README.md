# Shoot to Earn

An idle/incremental clicker game built with Phaser 3 where you buy and merge cannons to earn money automatically.

## Play Now

🎮 [Play the game here](https://yourusername.github.io/Cannon)

## Features

- **Buy & Merge Cannons**: Start with Level 1 cannons and merge them to create higher levels (up to Level 6)
- **Auto-Generate Income**: Cannons fire automatically and drop money based on weighted loot tables
- **Luck System**: Higher-level cannons have better luck mechanics (exponential, inverse, or linear modes)
- **Income Multipliers**: Purchase upgrades to increase all earnings
- **Offline Earnings**: Earn money even when you're away
- **Drag & Drop**: Rearrange cannons on a 5×6 grid
- **Save/Load**: Progress is automatically saved to browser localStorage
- **Diagnostic Dashboard**: Real-time pie charts showing drop distribution by cannon level

## How to Play

1. Start with one free Level 1 cannon
2. Earn money from automatic cannon shots
3. Buy more Level 1 cannons ($50 each, cost increases)
4. Drag same-level cannons together to merge into higher levels
5. Purchase income multipliers to scale earnings
6. Reach Level 6 cannons for maximum efficiency!

## Configuration

Game balance can be tweaked by editing `config.json`:
- Luck modes: `linear`, `exponential`, `inverse`
- Drop rates and values
- Cannon stats per level
- Grid size and UI positions
- Animation timings

## Local Development

Simply open `index.html` in a web browser. No build process required!

## Technologies

- **Phaser 3**: Game engine
- **JavaScript**: Game logic
- **JSON**: Configuration
- **localStorage**: Save data persistence

## License

Free to play and modify!
