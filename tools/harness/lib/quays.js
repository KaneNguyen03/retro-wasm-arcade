"use strict";

const BEACHES = [7, 13, 19, 26];
const CHOICES = { 1: "q_take", 2: "q_alt", 3: "q_build", 4: "q_takeover", 5: "q_house2", 6: "q_house3", 7: "q_keep" };

function invest({ botChoice, picked }) {
  if (CHOICES[botChoice]) return CHOICES[botChoice];
  if (picked && picked === botChoice) return "q_pick";
  throw new Error(`no button for suggestion ${botChoice} with lot choice ${picked}`);
}

module.exports = { BEACHES, invest };
