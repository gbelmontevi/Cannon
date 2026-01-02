window.addEventListener('beforeunload', () => {
    const game = Phaser.GAMES[0];
    if (!game) return;
    const scene = game.scene.getScene('GameScene');
    if (scene) scene.saveGame();
});

class GameScene extends Phaser.Scene {
    constructor() {
        super('GameScene');
        this.money = 0;
        this.cannons = [];
        this.colorCache = {};
        this.diagnostics = new DiagnosticsManager(this);
        this.fireSpeedLevel = 0;
    }

    preload() {
        // Load config with cache-busting parameter
        const timestamp = Date.now();
        this.load.json('config', `config.json?v=${timestamp}`);
        
        // Load the cannon image
        this.load.image('cannon_sprite', `cannon-04.png?v=${timestamp}`);
    }


    create() {
        // Config
        this.configData = this.cache.json.get('config');
        if (!this.configData) {
            console.error('Failed to load config.json');
            return;
        }
        
        this.maxCannonLevel = this.configData.game.maxCannonLevel;
        this.tickMs = this.configData.game.tickMs;
        this.moneyTable = this.configData.moneyTable;
        this.cannonCostGrowth = this.configData.cannon.costMultiplier;
        this.baseCannonCost = this.configData.cannon.baseCost;
        this.nextCannonCost = this.baseCannonCost;

        // Income multiplier
        this.multiplierLevel = 0;
        this.multiplierBaseCost = this.configData.multiplier.baseCost;
        this.multiplierCostExponent = this.configData.multiplier.costExponent;
        this.multiplierCostGrowth = level => this.multiplierBaseCost * Math.pow(this.multiplierCostExponent, level);

        // Grid
        this.gridRows = this.configData.grid.rows;
        this.gridCols = this.configData.grid.cols;
        this.gridCellWidth = this.configData.grid.cellWidth;
        this.gridCellHeight = this.configData.grid.cellHeight;
        this.gridOffsetX = this.configData.grid.offsetX;
        this.gridOffsetY = this.configData.grid.offsetY;
        this.gridOccupied = [];
        for (let r = 0; r < this.gridRows; r++) {
            this.gridOccupied[r] = Array(this.gridCols).fill(null);
        }

        // Title
        document.title = this.configData.game.name;
        this.add.text(400, 20, this.configData.game.name, { fontSize: '32px', color: '#fff', fontStyle: 'bold' }).setOrigin(0.5);

        // Money display
        this.money = 0;
        this.moneyText = this.add.text(10, 10, `Money: ${this.money}`, { fontSize: '20px', color: '#fff' });

        // Buttons
        this.createBuyButton();
        this.updateBuyButtonText();

        this.createMultiplierButton(); // NEW: income multiplier button
        this.updateMultiplierButtonText();
        this.createFireSpeedButton(); // NEW: fire speed upgrade button
        this.updateFireSpeedButtonText();

        this.createGearButton(); // Settings menu

        // Grid lines
        this.drawGrid();

        // Drag setup
        this.input.on('dragstart', (pointer, gameObject) => {
            gameObject.startX = gameObject.x;
            gameObject.startY = gameObject.y;
        });
        this.input.on('drag', (pointer, gameObject, dragX, dragY) => {
            gameObject.x = dragX;
            gameObject.y = dragY;
            if (gameObject.cannon) {
                gameObject.cannon.levelText.x = dragX;
                gameObject.cannon.levelText.y = dragY + 35;
            }
        });
        this.input.on('dragend', (pointer, gameObject) => {
            const cannon = gameObject.cannon;
            if (!cannon) return;

            const slot = this.getClosestCell(gameObject.x, gameObject.y);
            const existing = this.gridOccupied[slot.row][slot.col];

            if (existing && existing !== cannon) {
                if (existing.level === cannon.level) {
                    // Merge allowed, handled below
                } else {
                    // Cancel move
                    cannon.sprite.x = cannon.row !== undefined ? this.getCellCenter(cannon.row, cannon.col).x : cannon.sprite.startX;
                    cannon.sprite.y = cannon.row !== undefined ? this.getCellCenter(cannon.row, cannon.col).y : cannon.sprite.startY;
                    cannon.levelText.x = cannon.sprite.x;
                    cannon.levelText.y = cannon.sprite.y + 35;
                    return;
                }
            }

            // Free old cell
            if (cannon.row !== undefined && cannon.col !== undefined) {
                this.gridOccupied[cannon.row][cannon.col] = null;
            }

            // Snap cannon to cell
            cannon.sprite.x = slot.x;
            cannon.sprite.y = slot.y;
            cannon.levelText.x = slot.x;
            cannon.levelText.y = slot.y + 35;

            cannon.row = slot.row;
            cannon.col = slot.col;

            // Mark new cell
            this.gridOccupied[slot.row][slot.col] = cannon;

            // Check merge
            const target = this.findMergeTarget(cannon);
            if (target && target.level === cannon.level) {
                this.mergeCannons(cannon, target);
            }

            this.saveGame();
        });

        // Load saved game or start first cannon
        if (!this.loadGame()) {
            const slot = this.findNextFreeSlot();
            if (slot) this.addCannonToSlot(1, slot);
        }

        // Diagnostics
        if (this.configData.game.showDiags) {
            this.diagnostics.enable();
        }

        // Track tab visibility for earning while tabbed out
        this.tabHiddenTime = 0;
        document.addEventListener('visibilitychange', () => {
            if (document.hidden) {
                // Tab hidden - record the time
                this.tabHiddenTime = Date.now();
            } else {
                // Tab shown - calculate earnings during hidden period
                if (this.tabHiddenTime > 0) {
                    const hiddenMs = Date.now() - this.tabHiddenTime;
                    const hiddenTicks = Math.floor(hiddenMs / this.tickMs);
                    let tabEarnings = 0;

                    if (this.cannons && hiddenTicks > 0) {
                        for (const c of this.cannons) {
                            tabEarnings += hiddenTicks * this.getExpectedMoneyPerTick(c.level) * this.getIncomeMultiplier();
                        }
                    }

                    if (tabEarnings > 0) {
                        this.money += tabEarnings;
                        this.updateMoney();
                        console.log(`Tab earnings: +$${Math.floor(tabEarnings)}`);
                    }

                    this.tabHiddenTime = 0;
                }
            }
        });
    }


    // ---------------- GRID ----------------
    getCellCenter(row, col) {
        return {
            x: this.gridOffsetX + col * this.gridCellWidth + this.gridCellWidth / 2,
            y: this.gridOffsetY + row * this.gridCellHeight + this.gridCellHeight / 2
        };
    }

    findNextFreeSlot() {
        // Start from the bottom row and go up
        for (let row = this.gridRows - 1; row >= 0; row--) {
            for (let col = 0; col < this.gridCols; col++) {
                if (!this.gridOccupied[row][col]) {
                    const { x, y } = this.getCellCenter(row, col);
                    return { row, col, x, y };
                }
            }
        }
        return null; // no free slot
    }

    getClosestCell(x, y) {
        let col = Math.floor((x - this.gridOffsetX) / this.gridCellWidth);
        let row = Math.floor((y - this.gridOffsetY) / this.gridCellHeight);
        col = Phaser.Math.Clamp(col, 0, this.gridCols - 1);
        row = Phaser.Math.Clamp(row, 0, this.gridRows - 1);
        return { row, col, ...this.getCellCenter(row, col) };
    }

    addCannonToSlot(level, slot) {
        if (!slot) return;
        const cannon = this.spawnCannon(level, slot.x, slot.y);
        cannon.row = slot.row;
        cannon.col = slot.col;
        this.gridOccupied[slot.row][slot.col] = cannon;
    }

    // ---------------- CANNON ----------------
    createCannonTexture(level) {
        const size = 80 + level * 5;       // overall texture size
        const barrelLength = 40 + level * 3; // barrel length
        const barrelWidth = 12 + level;    // barrel thickness
        const wheelRadius = 10 + level;    // wheels
        const carriageWidth = barrelLength;
        const carriageHeight = 14 + level;

        const g = this.make.graphics({ add: false });

        // Colors
        const woodColor = Phaser.Display.Color.GetColor(150, 75, 0);
        const metalColor = Phaser.Display.Color.GetColor(80, 80, 80);
        const rimColor = Phaser.Display.Color.GetColor(40, 40, 40);

        const centerX = size / 2;
        const baseY = size - 20;

        // --- Barrel ---
        g.fillStyle(metalColor, 1);
        g.fillRect(centerX - barrelWidth / 2, baseY - carriageHeight - barrelLength, barrelWidth, barrelLength);
        g.lineStyle(2, rimColor);
        g.strokeRect(centerX - barrelWidth / 2, baseY - carriageHeight - barrelLength, barrelWidth, barrelLength);

        // --- Muzzle tip ---
        g.fillStyle(rimColor, 1);
        g.fillCircle(centerX, baseY - carriageHeight - barrelLength, barrelWidth / 2);

        // --- Carriage ---
        g.fillStyle(woodColor, 1);
        g.fillRoundedRect(centerX - carriageWidth / 2, baseY - carriageHeight, carriageWidth, carriageHeight, 4);
        g.lineStyle(2, rimColor);
        g.strokeRoundedRect(centerX - carriageWidth / 2, baseY - carriageHeight, carriageWidth, carriageHeight, 4);

        // --- Wheels ---
        const wheelY = baseY;
        const wheelOffset = carriageWidth / 2 - wheelRadius - 2;
        g.fillStyle(rimColor, 1);
        g.fillCircle(centerX - wheelOffset, wheelY, wheelRadius);
        g.fillCircle(centerX + wheelOffset, wheelY, wheelRadius);
        g.lineStyle(2, metalColor);
        g.strokeCircle(centerX - wheelOffset, wheelY, wheelRadius);
        g.strokeCircle(centerX + wheelOffset, wheelY, wheelRadius);

        // Generate texture
        g.generateTexture(`cannon_${level}`, size, size);
        g.destroy();
    }

    // ---------------- SPAWN CANNON ----------------
    spawnCannon(level, x, y, elapsed = 0) {
        const levelData = this.configData.cannon.levels[level] || {};
        const luck = levelData.luck || 1;
        const fireRate = levelData.fireRate * this.tickMs || this.tickMs;
        const tint = levelData.tint ?? 0xffffff;

        const sprite = this.add.sprite(x, y, 'cannon_sprite')
            .setInteractive({ draggable: true })
            .setOrigin(0.5)
            .setTint(tint);

        // Scale to fit grid
        const maxCellSize = Math.min(this.gridCellWidth, this.gridCellHeight);
        const scale = (maxCellSize - 20) / sprite.width;
        sprite.setScale(scale);

        // 🔒 SAVE BASE SCALE (CRITICAL)
        sprite.baseScale = scale;

        // Rotate to point upward
        sprite.setAngle(90);

        const levelText = this.add.text(
            x,
            y + maxCellSize / 2 - 10,
            `Lv ${level}`,
            { fontSize: '14px', color: '#ffffff' }
        ).setOrigin(0.5);

        const cannon = { level, sprite, levelText };
        sprite.cannon = cannon;

        // Initialize diagnostics tracking
        this.diagnostics.initializeCannon(cannon);

        // ---- INITIAL TIMER DELAY ----
        let initialDelay = fireRate - (elapsed % fireRate);
        if (initialDelay <= 0) initialDelay = 1;

        cannon.timer = this.time.addEvent({
            delay: initialDelay / this.getFireSpeedBonus(),
            loop: true,
            callback: () => {
                // Pick money reward
                const reward = this.pickMoney(cannon.level);
                const totalReward = reward.value * this.getIncomeMultiplier();  // apply multiplier
                this.money += totalReward;
                this.updateMoney();
                this.showFloatingText(sprite.x, sprite.y - this.configData.animations.floatingText.yOffset, { ...reward, value: totalReward });

                // Track and update diagnostics
                this.diagnostics.trackShot(cannon, reward);
                this.diagnostics.updateDisplay();

                // Recoil animation
                const recoilDistance = this.configData.animations.recoil.distance;
                const recoilDuration = this.configData.animations.recoil.duration;
                const angleRad = Phaser.Math.DegToRad(sprite.angle);

                const dx = Math.cos(angleRad) * recoilDistance;
                const dy = Math.sin(angleRad) * recoilDistance;

                if (sprite.recoilTween) sprite.recoilTween.stop();

                sprite.recoilTween = this.tweens.add({
                    targets: sprite,
                    x: sprite.x + dx,
                    y: sprite.y + dy,
                    duration: recoilDuration,
                    yoyo: true,
                    ease: 'Sine.easeOut'
                });

                // Reset delay to normal after first tick
                if (cannon.timer.delay !== fireRate / this.getFireSpeedBonus()) {
                    cannon.timer.delay = fireRate / this.getFireSpeedBonus();
                }

                this.saveGame();
            }
        });

        this.cannons.push(cannon);
        return cannon;
    }

    // ---------------- PICK MONEY ----------------
    pickMoney(level) {
        const levelData = this.configData.cannon.levels[level] || {};
        const luck = levelData.luck || 1;
        const luckMode = this.configData.game.luckMode || "linear";

        // Compute total weighted chance based on luck mode
        let total = 0;
        for (let i = 0; i < this.moneyTable.length; i++) {
            const entry = this.moneyTable[i];
            total += this.calculateWeight(entry, luck, luckMode, i);
        }

        // Random roll in total range
        const roll = Math.random() * total;

        let cumulative = 0;
        for (let i = 0; i < this.moneyTable.length; i++) {
            const entry = this.moneyTable[i];
            cumulative += this.calculateWeight(entry, luck, luckMode, i);
            if (roll <= cumulative) {
                return entry; // return the full entry {value, color, etc.}
            }
        }

        // fallback
        return this.moneyTable[0];
    }

    // Calculate weight for a money entry based on luck mode
    calculateWeight(entry, luck, luckMode, index) {
        switch (luckMode) {
            case "exponential":
                // Exponential scaling: rarer items benefit more from luck
                // Higher index = rarer item, gets exponential boost
                const rarityMultiplier = 1 + (index / this.moneyTable.length) * 0.5;
                return entry.chance * Math.pow(luck, rarityMultiplier);
            
            case "inverse":
                // Inverse weighting: divide by base value to favor high-value items
                // Lower value items get reduced weight with high luck
                const baseWeight = entry.chance / Math.max(1, Math.log10(entry.value));
                return baseWeight * luck;
            
            case "linear":
            default:
                // Linear scaling: all items scale equally (original behavior)
                return entry.chance * luck;
        }
    }

    // ---------------- EXPECTED MONEY PER TICK ----------------
    getExpectedMoneyPerTick(level) {
        const levelData = this.configData.cannon.levels[level] || {};
        const luck = levelData.luck || 1;
        const luckMode = this.configData.game.luckMode || "linear";

        // Calculate expected value using same weight calculation
        let totalWeight = 0;
        let totalValue = 0;
        
        for (let i = 0; i < this.moneyTable.length; i++) {
            const entry = this.moneyTable[i];
            const weight = this.calculateWeight(entry, luck, luckMode, i);
            totalWeight += weight;
            totalValue += entry.value * weight;
        }

        const expectedValue = totalValue / totalWeight;
        const fireRate = levelData.fireRate * this.tickMs || this.tickMs;

        return expectedValue * (this.tickMs / fireRate); // scale per tick
    }




    mergeCannons(a, b) {
        if (a.level >= this.maxCannonLevel) return;

        // Stop timers for both cannons
        if (a.timer) a.timer.remove();
        if (b.timer) b.timer.remove();

        // Target slot = where the merge happened (use b's slot)
        const targetRow = b.row;
        const targetCol = b.col;

        // Free old slots
        if (a.row != null && a.col != null) this.gridOccupied[a.row][a.col] = null;
        if (b.row != null && b.col != null) this.gridOccupied[b.row][b.col] = null;

        // Merge animation
        this.tweens.add({
            targets: [a.sprite, b.sprite],
            scale: 0,
            alpha: 0,
            duration: this.configData.animations.merge.duration,
            ease: 'Back.easeIn',
            onComplete: () => {
                // Destroy old cannons (clean up tweens first)
                if (a.sprite.recoilTween) a.sprite.recoilTween.stop();
                if (b.sprite.recoilTween) b.sprite.recoilTween.stop();
                a.sprite.destroy();
                a.levelText.destroy();
                b.sprite.destroy();
                b.levelText.destroy();

                this.cannons = this.cannons.filter(c => c !== a && c !== b);

                // New level after merge
                const newLevel = a.level + 1;
                const { x, y } = this.getCellCenter(targetRow, targetCol);

                // Spawn merged cannon with proper level data
                const merged = this.spawnCannon(newLevel, x, y);

                merged.row = targetRow;
                merged.col = targetCol;
                this.gridOccupied[targetRow][targetCol] = merged;

                // --- SCALE-IN USING BASE SCALE ---
                merged.sprite.setScale(0);
                merged.levelText.setScale(0);

                // Animate sprite
                this.tweens.add({
                    targets: merged.sprite,
                    scale: merged.sprite.baseScale,
                    duration: this.configData.animations.merge.scaleInDuration,
                    ease: 'Back.easeOut'
                });

                // Animate text
                this.tweens.add({
                    targets: merged.levelText,
                    scale: 1,
                    duration: this.configData.animations.merge.scaleInDuration,
                    ease: 'Back.easeOut'
                });

                // Save game after merge
                this.saveGame();
            }
        });
    }


    resetGridOccupancy() {
        for (let r = 0; r < this.gridRows; r++) {
            for (let c = 0; c < this.gridCols; c++) {
                this.gridOccupied[r][c] = null;
            }
        }
    }

    findMergeTarget(dragged) {
        const r1 = dragged.sprite.getBounds();
        return this.cannons.find(c => c !== dragged && Phaser.Geom.Intersects.RectangleToRectangle(r1, c.sprite.getBounds()));
    }

    updateMoney() {
        this.moneyText.setText(`Money: ${this.formatNumber(Math.floor(this.money))}`);
    }

    updateBuyButtonText() {
        this.buyDetailsText.setText(`$${this.formatNumber(this.nextCannonCost)}`);
    }

    formatNumber(num) {
        if (num >= 1_000_000_000) return (num / 1_000_000_000).toFixed(2) + 'B';
        if (num >= 1_000_000) return (num / 1_000_000).toFixed(2) + 'M';
        if (num >= 1_000) return (num / 1_000).toFixed(1) + 'K';
        return num.toString();
    }


    showFloatingText(x, y, money) {
        // money: { name, value, color }

        // Floating text
        const t = this.add.text(x, y, `+$${this.formatNumber(money.value)}`, {
            fontFamily: 'Lilita One',
            fontSize: '14px',
            color: '#ffd700',
            stroke: '#000',
            strokeThickness: 3
        }).setOrigin(0.5);

        // Convert color string (CSS name or hex) to Phaser color
        let phaserColor = 0xffffff; // fallback white
        try {
            phaserColor = Phaser.Display.Color.HexStringToColor(this.cssColorToHex(money.color)).color;
        } catch (e) {
            console.warn("Invalid color:", money.color);
        }

        // Placeholder "bill" as graphics
        const cash = this.add.graphics();
        cash.fillStyle(phaserColor, 1);
        cash.fillRoundedRect(x + 30, y - 7, 20, 14, 3);

        // Create mask to clip floating text to grid area
        const gridMask = this.make.graphics({ add: false });
        gridMask.fillStyle(0xffffff, 1);
        gridMask.fillRect(
            this.gridOffsetX,
            this.gridOffsetY,
            this.gridCols * this.gridCellWidth,
            this.gridRows * this.gridCellHeight
        );
        
        const mask = gridMask.createGeometryMask();
        t.setMask(mask);
        cash.setMask(mask);

        // Animate both
        this.tweens.add({
            targets: [t, cash],
            y: y - this.configData.animations.floatingText.yOffset,
            alpha: 0,
            duration: this.configData.animations.floatingText.duration,
            onComplete: () => {
                gridMask.destroy();
                t.destroy();
                cash.destroy();
            }
        });
    }

    // helper to convert CSS color name to hex string (cached)
    cssColorToHex(colorName) {
        if (this.colorCache[colorName]) {
            return this.colorCache[colorName];
        }
        const ctx = document.createElement("canvas").getContext("2d");
        ctx.fillStyle = colorName;
        this.colorCache[colorName] = ctx.fillStyle;
        return ctx.fillStyle; // returns hex string like "#ff0000"
    }




    // ---------------- BUY / RESET BUTTONS ----------------
    createBuyButton() {
        const cfg = this.configData.ui.bottomButtons;
        const x = cfg.startX + cfg.spacing * 0;
        const y = cfg.y;
        const bg = this.add.rectangle(x, y, cfg.width, cfg.height, 0x4444cc)
            .setInteractive({ useHandCursor: true });
        
        // Cost inside button
        this.buyDetailsText = this.add.text(x, y - 8, '', { fontSize: '11px', color: '#fff', fontStyle: 'bold' })
            .setOrigin(0.5);
        
        // Static button label
        this.add.text(x, y + 8, 'BUY', { fontSize: '11px', color: '#fff' })
            .setOrigin(0.5);
        
        // Details above button
        this.buyTitleText = this.add.text(x, y - 55, 'Level 1 Cannon', { fontSize: '11px', color: '#aaa' })
            .setOrigin(0.5);

        this.updateBuyButtonText();

        bg.on('pointerdown', () => {
            if (this.money < this.nextCannonCost) return;

            const slot = this.findNextFreeSlot();
            if (!slot) {
                console.log("No free grid slots available!");
                return;
            }

            this.money -= this.nextCannonCost;
            this.updateMoney();
            this.addCannonToSlot(1, slot);
            this.nextCannonCost = Math.ceil(this.nextCannonCost * this.cannonCostGrowth);
            this.updateBuyButtonText();
            this.saveGame();
        });
    }

    createResetButton() {
        const cfg = this.configData.ui.bottomButtons;
        const x = cfg.startX + cfg.spacing * 1;
        const y = cfg.y;
        const bg = this.add.rectangle(x, y, cfg.width, cfg.height, 0x884444)
            .setInteractive({ useHandCursor: true });
        this.resetButtonText = this.add.text(x, y, 'Reset Game', { fontSize: '14px', color: '#fff' })
            .setOrigin(0.5);

        bg.on('pointerdown', () => {
            if (confirm("Are you sure you want to reset the game?")) {
                // Clear saved game
                localStorage.removeItem('shoot_to_earn_save');

                // Destroy all cannon sprites and timers
                if (this.cannons) {
                    this.cannons.forEach(c => {
                        if (c.sprite && c.sprite.active) c.sprite.destroy();
                        if (c.levelText && c.levelText.active) c.levelText.destroy();
                        if (c.timer) c.timer.remove();
                    });
                }
                // Reset game state
                this.cannons = [];
                this.money = 0;
                this.nextCannonCost = this.baseCannonCost;
                this.resetGridOccupancy();

                // Restart scene cleanly
                this.scene.restart();
            }
        });
    }

    // ---------------- SAVE / LOAD ----------------
    saveGame() {
        try {
            localStorage.setItem('shoot_to_earn_save', JSON.stringify({
                configVersion: this.configData.configVersion,
                money: this.money,
                nextCannonCost: this.nextCannonCost,
                lastSaveTime: Date.now(),
                multiplierLevel: this.multiplierLevel,
                fireSpeedLevel: this.fireSpeedLevel,
                cannons: this.cannons.map(c => ({
                    level: c.level,
                    row: c.row,
                    col: c.col,
                    elapsed: c.timer ? c.timer.getElapsed() : 0
                }))
            }));
        } catch (e) {
            console.error('Failed to save game:', e);
        }
    }

    // ---------------- UPDATE OFFLINE EARNINGS ----------------
    loadGame() {
        const raw = localStorage.getItem('shoot_to_earn_save');
        if (!raw) return false;
        
        let data;
        try {
            data = JSON.parse(raw);
        } catch (e) {
            console.error('Failed to parse save data:', e);
            localStorage.removeItem('shoot_to_earn_save');
            return false;
        }

        this.multiplierLevel = data.multiplierLevel ?? 0;
        this.fireSpeedLevel = data.fireSpeedLevel ?? 0;

        const now = Date.now();
        const lastSave = data.lastSaveTime ?? now;
        const offlineMs = Math.max(0, now - lastSave);
        const offlineTicks = Math.floor(offlineMs / this.tickMs);

        let offlineEarnings = 0;
        this.money = data.money ?? 0;
        this.nextCannonCost = data.nextCannonCost ?? this.baseCannonCost;
        this.updateMoney();
        this.updateBuyButtonText();

        if (!data.cannons) return false;
        for (const c of data.cannons) {
            if (c.row != null && c.col != null && this.gridOccupied[c.row] && this.gridOccupied[c.row][c.col] === null) {
                const { x, y } = this.getCellCenter(c.row, c.col);
                const cannon = this.spawnCannon(c.level, x, y, c.elapsed ?? 0);
                cannon.row = c.row;
                cannon.col = c.col;
                this.gridOccupied[c.row][c.col] = cannon;
                offlineEarnings += offlineTicks * this.getExpectedMoneyPerTick(c.level) * this.getIncomeMultiplier();
            }
        }

        if (offlineEarnings > 0) {
            this.money += offlineEarnings;
            this.updateMoney();
            console.log(`AFK earnings: +$${Math.floor(offlineEarnings)}`);
        }

        this.updateMultiplierButtonText?.();
        this.updateFireSpeedButtonText?.();
        return true;
    }

    // ---------------- GRID ----------------
    drawGrid() {
        const g = this.add.graphics();
        g.lineStyle(2, 0xffffff, 0.15);
        g.fillStyle(0xffffff, 0.05);
        for (let row = 0; row < this.gridRows; row++) {
            for (let col = 0; col < this.gridCols; col++) {
                const x = this.gridOffsetX + col * this.gridCellWidth;
                const y = this.gridOffsetY + row * this.gridCellHeight;
                g.strokeRect(x, y, this.gridCellWidth, this.gridCellHeight);
                g.fillRect(x, y, this.gridCellWidth, this.gridCellHeight);
            }
        }
    }

    createMultiplierButton() {
        const cfg = this.configData.ui.bottomButtons;
        const x = cfg.startX + cfg.spacing * 1;
        const y = cfg.y;
        const bg = this.add.rectangle(x, y, cfg.width, cfg.height, 0x448844)
            .setInteractive({ useHandCursor: true });
        
        // Cost inside button
        this.multiplierDetailsText = this.add.text(x, y - 8, '', { fontSize: '11px', color: '#fff', fontStyle: 'bold' })
            .setOrigin(0.5);
        
        // Static button label
        this.add.text(x, y + 8, 'UPGRADE', { fontSize: '10px', color: '#fff' })
            .setOrigin(0.5);
        
        // Details above button
        this.multiplierTitleText = this.add.text(x, y - 55, '', { fontSize: '11px', color: '#aaa' })
            .setOrigin(0.5);

        this.updateMultiplierButtonText();

        bg.on('pointerdown', () => {
            const cost = this.multiplierCostGrowth(this.multiplierLevel);
            if (this.money < cost) return;
            this.money -= cost;
            this.multiplierLevel++;
            this.updateMoney();
            this.updateMultiplierButtonText();
            this.saveGame();
        });
    }

    // Growth function for multiplier cost
    multiplierCostGrowth(level) {
        return this.multiplierBaseCost * Math.pow(this.multiplierCostExponent, level);
    }

    // Updates the button text dynamically
    updateMultiplierButtonText() {
        const bonus = (1 + this.multiplierLevel * 0.1).toFixed(1);
        const cost = this.multiplierCostGrowth(this.multiplierLevel);
        this.multiplierDetailsText.setText(`$${this.formatNumber(cost)}`);
        this.multiplierTitleText.setText(`Income: x${bonus}`);
    }

    // Returns the effective multiplier to apply on cannon earnings
    getIncomeMultiplier() {
        return 1 + this.multiplierLevel * 0.1;
    }

    // Returns the fire speed bonus (as multiplier for fire rate)
    getFireSpeedBonus() {
        return 1 + this.fireSpeedLevel * this.configData.fireSpeed.bonusPerLevel;
    }

    createFireSpeedButton() {
        const cfg = this.configData.ui.bottomButtons;
        const x = cfg.startX + cfg.spacing * 2;
        const y = cfg.y;
        const bg = this.add.rectangle(x, y, cfg.width, cfg.height, 0x884488)
            .setInteractive({ useHandCursor: true });
        
        // Cost inside button
        this.fireSpeedDetailsText = this.add.text(x, y - 8, '', { fontSize: '11px', color: '#fff', fontStyle: 'bold' })
            .setOrigin(0.5);
        
        // Static button label
        this.add.text(x, y + 8, 'UPGRADE', { fontSize: '10px', color: '#fff' })
            .setOrigin(0.5);
        
        // Details above button
        this.fireSpeedTitleText = this.add.text(x, y - 55, '', { fontSize: '11px', color: '#aaa' })
            .setOrigin(0.5);

        this.updateFireSpeedButtonText();

        bg.on('pointerdown', () => {
            const cost = this.calculateFireSpeedCost(this.fireSpeedLevel);
            if (this.fireSpeedLevel >= this.configData.fireSpeed.maxLevel) return;
            if (this.money < cost) return;
            this.money -= cost;
            this.fireSpeedLevel++;
            this.updateMoney();
            this.updateFireSpeedButtonText();
            this.saveGame();
        });
    }

    calculateFireSpeedCost(level) {
        const baseCost = this.configData.fireSpeed.baseCost;
        const multiplier = this.configData.fireSpeed.costMultiplier;
        return Math.ceil(baseCost * Math.pow(multiplier, level));
    }

    updateFireSpeedButtonText() {
        const cost = this.calculateFireSpeedCost(this.fireSpeedLevel);
        const maxLevel = this.configData.fireSpeed.maxLevel;
        const bonus = (this.fireSpeedLevel * this.configData.fireSpeed.bonusPerLevel * 100).toFixed(1);
        
        if (this.fireSpeedLevel >= maxLevel) {
            this.fireSpeedDetailsText.setText('MAX');
            this.fireSpeedTitleText.setText(`Fire Rate: +${bonus}%`);
        } else {
            this.fireSpeedDetailsText.setText(`$${this.formatNumber(cost)}`);
            this.fireSpeedTitleText.setText(`Fire Rate: +${bonus}%`);
        }
    }

    createGearButton() {
        const cfg = this.configData.ui.gearButton;
        const bg = this.add.rectangle(cfg.x, cfg.y, cfg.size, cfg.size, 0x555555)
            .setInteractive({ useHandCursor: true });
        const text = this.add.text(cfg.x, cfg.y, '⚙', { fontSize: '24px', color: '#fff' })
            .setOrigin(0.5);

        this.settingsMenu = null;

        bg.on('pointerdown', () => {
            if (this.settingsMenu && this.settingsMenu.visible) {
                this.closeSettingsMenu();
            } else {
                this.openSettingsMenu();
            }
        });
    }

    openSettingsMenu() {
        if (this.settingsMenu) {
            this.settingsMenu.setVisible(true);
            return;
        }

        const menuX = 400;
        const menuY = 300;
        const menuWidth = 200;
        const menuHeight = 150;
        const buttonHeight = 40;

        // Background
        const bg = this.add.rectangle(menuX, menuY, menuWidth, menuHeight, 0x222222, 0.95)
            .setOrigin(0.5);
        
        // Border
        const border = this.add.graphics();
        border.lineStyle(2, 0x888888, 1);
        border.strokeRect(menuX - menuWidth / 2, menuY - menuHeight / 2, menuWidth, menuHeight);

        // About button
        const aboutBtn = this.add.rectangle(menuX, menuY - 50, 180, buttonHeight, 0x444444)
            .setInteractive({ useHandCursor: true });
        const aboutText = this.add.text(menuX, menuY - 50, 'About', { fontSize: '16px', color: '#fff' })
            .setOrigin(0.5);

        aboutBtn.on('pointerdown', () => {
            alert('Shoot to Earn\n\nAn idle clicker game where you buy and merge cannons to earn money!\n\nMade with Phaser 3');
        });

        // Reset button
        const resetBtn = this.add.rectangle(menuX, menuY, 180, buttonHeight, 0x884444)
            .setInteractive({ useHandCursor: true });
        const resetText = this.add.text(menuX, menuY, 'Reset Game', { fontSize: '16px', color: '#fff' })
            .setOrigin(0.5);

        resetBtn.on('pointerdown', () => {
            if (confirm("Are you sure you want to reset the game?")) {
                this.closeSettingsMenu();
                // Clear saved game
                localStorage.removeItem('shoot_to_earn_save');

                // Destroy all cannon sprites and timers
                if (this.cannons) {
                    this.cannons.forEach(c => {
                        if (c.sprite && c.sprite.active) c.sprite.destroy();
                        if (c.levelText && c.levelText.active) c.levelText.destroy();
                        if (c.timer) c.timer.remove();
                    });
                }
                // Reset game state
                this.cannons = [];
                this.money = 0;
                this.nextCannonCost = this.baseCannonCost;
                this.multiplierLevel = 0;
                this.fireSpeedLevel = 0;
                this.resetGridOccupancy();

                // Restart scene cleanly
                this.scene.restart();
            }
        });

        // Close button
        const closeBtn = this.add.rectangle(menuX, menuY + 50, 180, buttonHeight, 0x555555)
            .setInteractive({ useHandCursor: true });
        const closeText = this.add.text(menuX, menuY + 50, 'Close', { fontSize: '16px', color: '#fff' })
            .setOrigin(0.5);

        closeBtn.on('pointerdown', () => {
            this.closeSettingsMenu();
        });

        this.settingsMenu = this.add.group([bg, border, aboutBtn, aboutText, resetBtn, resetText, closeBtn, closeText]);
    }

    closeSettingsMenu() {
        if (this.settingsMenu) {
            this.settingsMenu.setVisible(false);
        }
    }
}

// ---------------- GAME ----------------
new Phaser.Game({
    type: Phaser.AUTO,
    width: 800,
    height: 800,
    backgroundColor: '#1e1e1e',
    scene: GameScene
});
