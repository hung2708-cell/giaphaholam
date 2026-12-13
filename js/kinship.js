/**
 * THUẬT TOÁN TÍNH XƯNG HÔ CHUẨN PHONG TỤC VIỆT NAM THEO TỔ TIÊN CHUNG GẦN NHẤT (LCA)
 * - Hỗ trợ chế độ Chuẩn Bắc Bộ (ưu tiên tuyệt đối thứ tự Chi/Nhánh từ LCA)
 *   và Linh hoạt Nam Bộ (xét tuổi sinh học ở đời ngang hàng).
 * - Phân biệt Bên Nội / Bên Ngoại, Bác / Chú / Cô / Cậu / Dì, và Con Dâu / Con Rể.
 * - Trả về chuỗi huyết thống bắc cầu để hiển thị sơ đồ giải thích.
 */

function compareSeniority(p1, p2) {
  if (!p1 || !p2) return 0;
  const o1 = Number(p1.birthOrder) || 99;
  const o2 = Number(p2.birthOrder) || 99;
  if (o1 !== o2) return o1 - o2;
  const y1 = Number(p1.birthYear) || 9999;
  const y2 = Number(p2.birthYear) || 9999;
  if (y1 !== y2) return y1 - y2;
  return String(p1.id).localeCompare(String(p2.id));
}

function compareAge(p1, p2) {
  if (!p1 || !p2) return 0;
  const y1 = Number(p1.birthYear) || 9999;
  const y2 = Number(p2.birthYear) || 9999;
  if (y1 !== y2) return y1 - y2;
  return compareSeniority(p1, p2);
}

function hasParentsInTree(m, map) {
  return Boolean((m.fatherId && map.has(m.fatherId)) || (m.motherId && map.has(m.motherId)));
}

function getBloodAnchor(person, map) {
  if (hasParentsInTree(person, map)) {
    return { anchor: person, marriedIn: false, spouse: null };
  }
  const spId = (person.spouseIds || []).find((sid) => map.has(sid));
  const sp = spId ? map.get(spId) : null;
  if (sp && (hasParentsInTree(sp, map) || person.relationRole === "dau" || person.relationRole === "re")) {
    return { anchor: sp, marriedIn: true, spouse: person };
  }
  return { anchor: person, marriedIn: false, spouse: null };
}

/**
 * Tìm tất cả đường đi từ person lên các tổ tiên: mỗi đường là mảng [ancestor, ..., person]
 */
function getAncestorPaths(personId, map) {
  const results = [];
  const dfs = (currId, pathDown) => {
    const m = map.get(currId);
    if (!m) return;
    const nextPath = [m, ...pathDown];
    results.push(nextPath);
    if (m.fatherId && map.has(m.fatherId)) dfs(m.fatherId, nextPath);
    if (m.motherId && map.has(m.motherId)) dfs(m.motherId, nextPath);
  };
  dfs(personId, []);
  return results;
}

/**
 * Tìm Tổ tiên chung gần nhất (LCA) giữa anchorA và anchorB
 */
function findLCA(anchorA, anchorB, map) {
  const pathsA = getAncestorPaths(anchorA.id, map);
  const pathsB = getAncestorPaths(anchorB.id, map);

  let best = null;
  for (const pA of pathsA) {
    for (const pB of pathsB) {
      if (pA[0].id !== pB[0].id) continue;
      const depthA = pA.length - 1;
      const depthB = pB.length - 1;
      const score = depthA + depthB;
      if (!best || score < best.score) {
        best = { lca: pA[0], pathA: pA, pathB: pB, depthA, depthB, score };
      }
    }
  }
  return best;
}

function mapSpouseTitle(baseTitle, spouseGender) {
  const t = baseTitle;
  if (t.includes("Bác (Bác trai)")) return spouseGender === "female" ? "Bác gái" : "Bác rể";
  if (t === "Bác gái" || t.includes("Bác")) return spouseGender === "male" ? "Bác rể" : "Bác gái";
  if (t === "Chú") return "Thím";
  if (t === "Cô") return "Chú rể (Dượng)";
  if (t === "Cậu") return "Mợ";
  if (t === "Dì") return "Dượng";
  if (t === "Anh trai") return "Chị dâu";
  if (t === "Chị gái") return "Anh rể";
  if (t === "Em trai") return "Em dâu";
  if (t === "Em gái") return "Em rể";
  if (t === "Anh họ") return "Chị dâu họ";
  if (t === "Chị họ") return "Anh rể họ";
  if (t.startsWith("Em họ")) return spouseGender === "female" ? "Em dâu họ" : "Em rể họ";
  if (t === "Con trai") return "Con dâu";
  if (t === "Con gái") return "Con rể";
  if (t === "Ông nội") return "Bà nội";
  if (t === "Bà nội") return "Ông nội";
  if (t === "Ông ngoại") return "Bà ngoại";
  if (t === "Bà ngoại") return "Ông ngoại";
  return t;
}

function computeBloodRelationship(bloodA, bloodB, lcaInfo, region) {
  const { lca, pathA, pathB, depthA, depthB } = lcaInfo;

  // 1. Chính một người
  if (bloodA.id === bloodB.id) {
    return {
      aCallsB: "Chính mình",
      bCallsA: "Chính mình",
      explanation: "Cùng một thành viên huyết thống."
    };
  }

  // 2. A là Tổ tiên trực hệ của B (depthA === 0)
  if (depthA === 0) {
    if (depthB === 1) {
      return {
        aCallsB: bloodB.gender === "male" ? "Con trai" : "Con gái",
        bCallsA: bloodA.gender === "male" ? "Cha (Bố)" : "Mẹ",
        explanation: `${bloodA.fullName} là thân sinh trực tiếp của ${bloodB.fullName}.`
      };
    }
    if (depthB === 2) {
      const parentOfB = pathB[1];
      const side = parentOfB.gender === "male" ? "nội" : "ngoại";
      return {
        aCallsB: `Cháu ${side}`,
        bCallsA: `${bloodA.gender === "male" ? "Ông" : "Bà"} ${side}`,
        explanation: `${bloodA.fullName} là ${bloodA.gender === "male" ? "ông" : "bà"} ${side} của ${bloodB.fullName} (qua ${parentOfB.fullName}).`
      };
    }
    if (depthB === 3) {
      return {
        aCallsB: "Chắt",
        bCallsA: bloodA.gender === "male" ? "Cụ ông" : "Cụ bà",
        explanation: `${bloodA.fullName} là cụ (đời trên 3 bậc) của ${bloodB.fullName}.`
      };
    }
    return {
      aCallsB: "Chút",
      bCallsA: bloodA.gender === "male" ? "Kỵ ông" : "Kỵ bà",
      explanation: `${bloodA.fullName} là bậc tiền nhân cách ${bloodB.fullName} ${depthB} đời.`
    };
  }

  // 3. B là Tổ tiên trực hệ của A (depthB === 0)
  if (depthB === 0) {
    const rev = computeBloodRelationship(bloodB, bloodA, {
      lca, pathA: pathB, pathB: pathA, depthA: depthB, depthB: depthA
    }, region);
    return { aCallsB: rev.bCallsA, bCallsA: rev.aCallsB, explanation: rev.explanation };
  }

  // 4. Anh chị em ruột (depthA === 1 && depthB === 1)
  if (depthA === 1 && depthB === 1) {
    const aOlder = compareSeniority(bloodA, bloodB) < 0;
    return {
      aCallsB: aOlder ? (bloodB.gender === "male" ? "Em trai" : "Em gái") : (bloodB.gender === "male" ? "Anh trai" : "Chị gái"),
      bCallsA: aOlder ? (bloodA.gender === "male" ? "Anh trai" : "Chị gái") : (bloodA.gender === "male" ? "Em trai" : "Em gái"),
      explanation: `Cùng là con của ${lca.fullName}; ${aOlder ? bloodA.fullName : bloodB.fullName} sinh trước (thứ bậc trên).`
    };
  }

  // 5. Bác / Chú / Cô / Cậu / Dì — Cháu (depthA === 1 && depthB === 2)
  if (depthA === 1 && depthB === 2) {
    const parentB = pathB[1];
    const side = parentB.gender === "male" ? "nội" : "ngoại";
    const aOlderThanParent = compareSeniority(bloodA, parentB) < 0;

    let bCallsA = "";
    if (side === "nội") {
      if (aOlderThanParent) {
        bCallsA = bloodA.gender === "male" ? "Bác (Bác trai)" : "Bác gái";
      } else {
        bCallsA = bloodA.gender === "male" ? "Chú" : "Cô";
      }
    } else {
      bCallsA = bloodA.gender === "male" ? "Cậu" : "Dì";
    }

    return {
      aCallsB: "Cháu",
      bCallsA,
      explanation: `${bloodA.fullName} là ${aOlderThanParent ? "anh/chị" : "em"} ruột của ${parentB.gender === "male" ? "bố" : "mẹ"} ${bloodB.fullName} (${side === "nội" ? "bên nội" : "bên ngoại"}).`
    };
  }

  if (depthA === 2 && depthB === 1) {
    const rev = computeBloodRelationship(bloodB, bloodA, {
      lca, pathA: pathB, pathB: pathA, depthA: depthB, depthB: depthA
    }, region);
    return { aCallsB: rev.bCallsA, bCallsA: rev.aCallsB, explanation: rev.explanation };
  }

  // 6. Cùng đời ngang hàng (depthA === depthB >= 2)
  if (depthA === depthB) {
    const branchA = pathA[1];
    const branchB = pathB[1];
    const branchASenior = compareSeniority(branchA, branchB) < 0;
    const ageAOlder = compareAge(bloodA, bloodB) < 0;

    let aIsSenior;
    let reason;
    if (region === "north") {
      aIsSenior = branchASenior;
      reason = `Theo chuẩn Bắc Bộ (ưu tiên Chi/Nhánh): nhánh ${branchASenior ? branchA.fullName : branchB.fullName} thuộc cành trên (thứ tự sinh ${branchASenior ? branchA.birthOrder : branchB.birthOrder}) so với nhánh ${branchASenior ? branchB.fullName : branchA.fullName}, nên làm Anh/Chị bất kể tuổi tác.`;
    } else {
      aIsSenior = ageAOlder;
      reason = `Theo chế độ linh hoạt Nam Bộ (xét tuổi sinh học ở đời ngang hàng): ${ageAOlder ? bloodA.fullName : bloodB.fullName} (${ageAOlder ? bloodA.birthYear || "?" : bloodB.birthYear || "?"}) lớn tuổi hơn nên gọi là Anh/Chị.`;
    }

    return {
      aCallsB: aIsSenior ? (bloodB.gender === "male" ? "Em họ (nam)" : "Em họ (nữ)") : (bloodB.gender === "male" ? "Anh họ" : "Chị họ"),
      bCallsA: aIsSenior ? (bloodA.gender === "male" ? "Anh họ" : "Chị họ") : (bloodA.gender === "male" ? "Em họ (nam)" : "Em họ (nữ)"),
      explanation: reason
    };
  }

  // 7. Khác đời tổng quát (Bác/Chú/Cô/Cậu/Dì họ, Ông/Bà họ...)
  const genDiff = depthB - depthA; // > 0 nghĩa là A thuộc bậc trên
  if (genDiff === 1) {
    const branchA = pathA[1];
    const branchB = pathB[1];
    const branchASenior = compareSeniority(branchA, branchB) < 0;
    const termA = branchASenior
      ? (bloodA.gender === "male" ? "Bác họ" : "Bác gái họ")
      : (bloodA.gender === "male" ? "Chú họ" : "Cô họ");
    return {
      aCallsB: "Cháu họ",
      bCallsA: termA,
      explanation: `${bloodA.fullName} thuộc bậc trên 1 đời so với ${bloodB.fullName} tính từ tổ tiên chung ${lca.fullName}.`
    };
  }
  if (genDiff === -1) {
    const rev = computeBloodRelationship(bloodB, bloodA, {
      lca, pathA: pathB, pathB: pathA, depthA: depthB, depthB: depthA
    }, region);
    return { aCallsB: rev.bCallsA, bCallsA: rev.aCallsB, explanation: rev.explanation };
  }
  if (genDiff >= 2) {
    return {
      aCallsB: genDiff >= 3 ? "Chắt họ" : "Cháu họ",
      bCallsA: genDiff >= 3 ? (bloodA.gender === "male" ? "Cụ họ" : "Cụ bà họ") : (bloodA.gender === "male" ? "Ông họ" : "Bà họ"),
      explanation: `${bloodA.fullName} thuộc bậc trên ${genDiff} đời so với ${bloodB.fullName} từ tổ tiên chung ${lca.fullName}.`
    };
  }
  const absDiff = Math.abs(genDiff);
  return {
    aCallsB: absDiff >= 3 ? (bloodB.gender === "male" ? "Cụ họ" : "Cụ bà họ") : (bloodB.gender === "male" ? "Ông họ" : "Bà họ"),
    bCallsA: absDiff >= 3 ? "Chắt họ" : "Cháu họ",
    explanation: `${bloodB.fullName} thuộc bậc trên ${absDiff} đời so với ${bloodA.fullName} từ tổ tiên chung ${lca.fullName}.`
  };
}

export function calculateKinship(members, idA, idB, { region = "north" } = {}) {
  const map = new Map(members.map((m) => [m.id, m]));
  const A = map.get(idA);
  const B = map.get(idB);

  if (!A || !B) {
    return { aCallsB: "—", bCallsA: "—", explanation: "Vui lòng chọn đủ hai thành viên.", chain: [] };
  }
  if (A.id === B.id) {
    return { aCallsB: "Chính mình", bCallsA: "Chính mình", explanation: "Hai người được chọn là cùng một thành viên.", chain: [A.fullName] };
  }

  // Vợ chồng trực tiếp
  if ((A.spouseIds || []).includes(B.id) || (B.spouseIds || []).includes(A.id)) {
    return {
      aCallsB: B.gender === "male" ? "Chồng (Anh)" : "Vợ (Em)",
      bCallsA: A.gender === "male" ? "Chồng (Anh)" : "Vợ (Em)",
      explanation: "Quan hệ hôn nhân trực tiếp (Vợ – Chồng).",
      chain: [`${A.fullName}`, "💍 Vợ/Chồng", `${B.fullName}`]
    };
  }

  const ancA = getBloodAnchor(A, map);
  const ancB = getBloodAnchor(B, map);

  const lcaInfo = findLCA(ancA.anchor, ancB.anchor, map);
  if (!lcaInfo) {
    return {
      aCallsB: "Chưa rõ quan hệ",
      bCallsA: "Chưa rõ quan hệ",
      explanation: "Hai thành viên chưa có tổ tiên chung trên cây gia phả hiện tại.",
      chain: []
    };
  }

  const base = computeBloodRelationship(ancA.anchor, ancB.anchor, lcaInfo, region);
  let aCallsB = base.aCallsB;
  let bCallsA = base.bCallsA;
  let extraNote = "";

  // Quy đổi ăn theo nếu B là Con Dâu / Con Rể
  if (ancB.marriedIn) {
    if (ancA.anchor.id === ancB.anchor.id) {
      aCallsB = B.gender === "male" ? "Chồng" : "Vợ";
    } else {
      aCallsB = mapSpouseTitle(aCallsB, B.gender);
    }
    extraNote += ` ${B.fullName} là ${B.gender === "female" ? "vợ" : "chồng"} của ${ancB.anchor.fullName} nên ăn theo vai vế bạn đời.`;
  }

  // Quy đổi ăn theo nếu A là Con Dâu / Con Rể
  if (ancA.marriedIn) {
    if (ancA.anchor.id === ancB.anchor.id) {
      bCallsA = A.gender === "male" ? "Chồng" : "Vợ";
    } else {
      bCallsA = mapSpouseTitle(bCallsA, A.gender);
    }
    if (bCallsA === "Cha (Bố)" || bCallsA === "Mẹ") {
      // Đã xử lý chiều ngược
    }
    if (aCallsB === "Cha (Bố)" || aCallsB === "Mẹ") {
      const sideLabel = ancA.anchor.gender === "male" ? "chồng" : "vợ";
      aCallsB = `${B.gender === "male" ? "Bố" : "Mẹ"} ${sideLabel}`;
    }
    extraNote += ` ${A.fullName} là ${A.gender === "female" ? "vợ" : "chồng"} của ${ancA.anchor.fullName} nên ăn theo vai vế bạn đời.`;
  }

  // Tạo sơ đồ chuỗi huyết thống bắc cầu: A -> ... -> LCA -> ... -> B
  const upChain = lcaInfo.pathA.slice(1).reverse().map((m) => m.fullName);
  const downChain = lcaInfo.pathB.slice(1).map((m) => m.fullName);
  const chain = [];
  if (ancA.marriedIn) chain.push(`${A.fullName} (💍 bạn đời)`);
  chain.push(...upChain);
  chain.push(`👑 ${lcaInfo.lca.fullName} (Tổ tiên chung)`);
  chain.push(...downChain);
  if (ancB.marriedIn) chain.push(`${B.fullName} (💍 bạn đời)`);

  return {
    aCallsB,
    bCallsA,
    explanation: `${base.explanation}${extraNote}`.trim(),
    chain,
    lcaName: lcaInfo.lca.fullName
  };
}
