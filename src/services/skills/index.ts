export { register, getSkills, matchSkill, runSkill } from "./registry";
export { timeSkill } from "./time";
export { reminderSkill } from "./reminder";
export { tradingSkill } from "./trading";

// Register trading skill so it works when user speaks/types trading-related text
import { register } from "./registry";
import { tradingSkill } from "./trading";
register(tradingSkill);
