class DiagnosticsManager {
    constructor(scene) {
        this.scene = scene;
        this.graphics = null;
        this.enabled = false;
        this.levelLabels = {}; // Store labels by level
        
        // Track data by level instead of individual cannons
        this.levelData = {};
        for (let lvl = 1; lvl <= 6; lvl++) {
            this.levelData[lvl] = {
                distribution: {},
                totalShots: 0
            };
        }
    }

    enable() {
        this.enabled = true;
        
        // Initialize distribution for each level
        for (let lvl = 1; lvl <= 6; lvl++) {
            for (const entry of this.scene.moneyTable) {
                this.levelData[lvl].distribution[entry.name] = 0;
            }
        }
        
        this.createDisplay();
    }

    initializeCannon(cannon) {
        // No longer needed per-cannon, but keep for compatibility
    }

    trackShot(cannon, reward) {
        if (!this.enabled) return;
        
        const level = cannon.level;
        if (!this.levelData[level]) return;
        
        this.levelData[level].distribution[reward.name] = (this.levelData[level].distribution[reward.name] || 0) + 1;
        this.levelData[level].totalShots++;
    }

    updateDisplay() {
        if (!this.enabled || !this.graphics) return;
        this.render();
    }

    createDisplay() {
        const diagY = 620;
        
        // Background
        this.scene.add.rectangle(400, diagY + 90, 780, 160, 0x000000, 0.8).setOrigin(0.5);
        
        // Title
        this.scene.add.text(400, diagY, 'DIAGNOSTIC: Drop Distribution by Cannon Level', {
            fontSize: '16px',
            color: '#ffff00',
            fontStyle: 'bold'
        }).setOrigin(0.5);

        // Create graphics object for charts
        this.graphics = this.scene.add.graphics();
        
        this.render();
    }

    render() {
        if (!this.graphics) return;
        
        this.graphics.clear();
        
        const startX = 80;
        const diagY = 680;
        const pieRadius = 35;
        const levelSpacing = 120;
        
        // Count cannons by level
        const cannonCountByLevel = {};
        for (let level = 1; level <= 6; level++) {
            cannonCountByLevel[level] = 0;
        }
        this.scene.cannons.forEach(cannon => {
            if (cannonCountByLevel[cannon.level] !== undefined) {
                cannonCountByLevel[cannon.level]++;
            }
        });
        
        // Show all 6 levels
        for (let level = 1; level <= 6; level++) {
            const levelInfo = this.levelData[level];
            const cannonCount = cannonCountByLevel[level];
            const avgShots = cannonCount > 0 ? Math.floor(levelInfo.totalShots / cannonCount) : 0;
            const xOffset = startX + (level - 1) * levelSpacing;
            
            // Label - show average shots per cannon
            if (!this.levelLabels[level]) {
                this.levelLabels[level] = this.scene.add.text(xOffset, diagY - pieRadius - 15, `Lv${level} (${avgShots})`, {
                    fontSize: '12px',
                    color: '#ffffff'
                }).setOrigin(0.5);
            } else {
                this.levelLabels[level].setText(`Lv${level} (${avgShots})`);
            }
            
            // Draw pie chart
            if (levelInfo.totalShots > 0) {
                let startAngle = -Math.PI / 2; // Start at top
                
                this.scene.moneyTable.forEach((entry) => {
                    const count = levelInfo.distribution[entry.name] || 0;
                    const percentage = count / levelInfo.totalShots;
                    const sliceAngle = percentage * Math.PI * 2;
                    
                    if (percentage > 0) {
                        // Convert color to Phaser format
                        let phaserColor = 0xffffff;
                        try {
                            phaserColor = Phaser.Display.Color.HexStringToColor(this.scene.cssColorToHex(entry.color)).color;
                        } catch (e) {
                            phaserColor = 0xffffff;
                        }
                        
                        // Draw pie slice
                        this.graphics.fillStyle(phaserColor, 0.8);
                        this.graphics.slice(xOffset, diagY, pieRadius, startAngle, startAngle + sliceAngle, false);
                        this.graphics.fillPath();
                        
                        // Draw border
                        this.graphics.lineStyle(1, 0xffffff, 0.5);
                        this.graphics.slice(xOffset, diagY, pieRadius, startAngle, startAngle + sliceAngle, false);
                        this.graphics.strokePath();
                        
                        startAngle += sliceAngle;
                    }
                });
            } else {
                // Draw empty circle if no shots
                this.graphics.lineStyle(2, 0x666666, 0.5);
                this.graphics.strokeCircle(xOffset, diagY, pieRadius);
            }
        }
    }

    destroy() {
        if (this.graphics) {
            this.graphics.destroy();
            this.graphics = null;
        }
        
        // Clean up labels
        for (let level in this.levelLabels) {
            if (this.levelLabels[level]) {
                this.levelLabels[level].destroy();
            }
        }
        this.levelLabels = {};
    }
}
