import * as React from "react";
import * as ReactDOM from "react-dom";
import { moment } from "obsidian";

interface HeatmapProps {
    data: any[];
}

interface TooltipState {
    text: {
        dateLine: string;
        copy: string;
    } | null;
    targetRect: {
        left: number;
        right: number;
        top: number;
        bottom: number;
        height: number;
    } | null;
    x: number;
    y: number;
}

const WEEKDAY_LABELS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const WEEKDAY_SHORT_LABELS = ["M", "T", "W", "T", "F", "S", "S"];
const WEEK_COUNT = 53;
const COPY_POOLS = {
    en: [
    {
        max: 0,
        messages: [
            "No words recorded yet. A quiet day is still a day.",
            "0 words today. The page is waiting patiently.",
            "Nothing added here yet. Tomorrow still has room.",
        ],
    },
    {
        max: 149,
        messages: [
            "{count} words. A small spark, but it counts.",
            "{count} words. You left a footprint on the page.",
            "{count} words. A gentle start is still motion.",
        ],
    },
    {
        max: 399,
        messages: [
            "{count} words. Nice, the idea got some shape.",
            "{count} words. A steady little writing session.",
            "{count} words. The page is warming up.",
        ],
    },
    {
        max: 749,
        messages: [
            "{count} words. Solid progress, clean and visible.",
            "{count} words. That is a real chunk of thought.",
            "{count} words. The graph is starting to glow.",
        ],
    },
    {
        max: 1499,
        messages: [
            "{count} words. Big writing day, nicely done.",
            "{count} words. You gave this day some weight.",
            "{count} words. That is momentum with fingerprints.",
        ],
    },
    {
        messages: [
            "{count} words. A serious writing sprint.",
            "{count} words. This square has earned its color.",
            "{count} words. A full-on note-making day.",
        ],
    },
    ],
    zh: [
    {
        max: 0,
        messages: [
            "今天还没有记录字数。安静的一天也很好。",
            "0 个字。页面还在等你开口。",
            "这里暂时空着，想法也许正在路上。",
            "今天没有新增文字，留白也算整理的一部分。",
        ],
    },
    {
        max: 149,
        messages: [
            "{count} 个字。小小一笔，也算向前走了。",
            "{count} 个字。今天在页面上留下了脚印。",
            "{count} 个字。轻轻开始，也是开始。",
            "{count} 个字。火苗不大，但已经亮了。",
        ],
    },
    {
        max: 399,
        messages: [
            "{count} 个字。想法开始有轮廓了。",
            "{count} 个字。一次稳稳的小推进。",
            "{count} 个字。页面慢慢热起来了。",
            "{count} 个字。今天写得不急，但很扎实。",
        ],
    },
    {
        max: 749,
        messages: [
            "{count} 个字。很实在的一段进展。",
            "{count} 个字。这已经是一块完整的思考了。",
            "{count} 个字。热力图开始发光。",
            "{count} 个字。今天的笔记有分量。",
        ],
    },
    {
        max: 1499,
        messages: [
            "{count} 个字。今天写得相当漂亮。",
            "{count} 个字。这一天被认真填满了。",
            "{count} 个字。手感很好，节奏也起来了。",
            "{count} 个字。明显是一场高质量输出。",
        ],
    },
    {
        messages: [
            "{count} 个字。今天是爆发式写作。",
            "{count} 个字。这个格子值得骄傲一下。",
            "{count} 个字。笔记库今天吃得很饱。",
            "{count} 个字。这不是记录，是一场推进。",
        ],
    },
    ],
};

const getColorLevel = (count: number) => {
    if (count < 150) {
        return 1;
    }
    if (count < 400) {
        return 2;
    }
    if (count < 750) {
        return 3;
    }
    if (count < 1500) {
        return 4;
    }
    return 5;
}

const getDateKey = (date: Date) => {
    return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

const getDateLabel = (date: Date) => {
    const year = date.getFullYear();
    const monthValue = date.getMonth() + 1;
    const dayValue = date.getDate();
    const month = monthValue < 10 ? `0${monthValue}` : String(monthValue);
    const day = dayValue < 10 ? `0${dayValue}` : String(dayValue);
    return `${year}-${month}-${day}`;
}

const getMonthLabel = (date: Date) => {
    return date.toLocaleDateString(undefined, { month: "short" });
}

const addDays = (date: Date, days: number) => {
    const next = new Date(date);
    next.setDate(next.getDate() + days);
    return next;
}

const getStableIndex = (seed: string, length: number) => {
    let hash = 0;

    for (let i = 0; i < seed.length; i++) {
        hash = ((hash << 5) - hash) + seed.charCodeAt(i);
        hash |= 0;
    }

    return Math.abs(hash) % length;
}

const getCopyLanguage = () => {
    return moment.locale().toLowerCase().startsWith("zh") ? "zh" : "en";
}

const getCopyForCount = (count: number, dateKey: string) => {
    const language = getCopyLanguage();
    const pools = COPY_POOLS[language];
    const pool = pools.find((item) => item.max === undefined || count <= item.max) || pools[pools.length - 1];
    const message = pool.messages[getStableIndex(`${dateKey}-${count}`, pool.messages.length)].replace("{count}", String(count));

    if (language === "zh") {
        return message.replace(/^\d+ 个字。/, "");
    }

    return message.replace(/^\d+ words\. /, "").replace(/^0 words today\. /, "");
}

const getCountLabel = (count: number) => {
    return getCopyLanguage() === "zh" ? `${count} 个字` : `${count} words`;
}

const getTooltipDateLine = (date: Date, count: number) => {
    const dateLabel = getDateLabel(date);
    return `${dateLabel} · ${getCountLabel(count)}`;
}

const getTooltipTargetRect = (target: HTMLElement) => {
    const rect = target.getBoundingClientRect();

    return {
        left: rect.left,
        right: rect.right,
        top: rect.top,
        bottom: rect.bottom,
        height: rect.height,
    };
}

const getTooltipPosition = (
    rect: TooltipState["targetRect"],
    tooltipSize = { width: 220, height: 60 }
) => {
    if (!rect) {
        return {
            x: 0,
            y: 0,
        };
    }

    const offset = 8;
    let x = rect.right + offset;
    let y = rect.top + Math.max(0, (rect.height - tooltipSize.height) / 2);

    if (x + tooltipSize.width > window.innerWidth) {
        x = rect.left - tooltipSize.width - offset;
    }

    if (y + tooltipSize.height > window.innerHeight) {
        y = rect.bottom - tooltipSize.height;
    }

    return {
        x: Math.max(8, x),
        y: Math.max(8, y),
    };
}

class Heatmap extends React.Component<HeatmapProps, TooltipState> {
    tooltipRef = React.createRef<HTMLDivElement>();

    state: TooltipState = {
        text: null,
        targetRect: null,
        x: 0,
        y: 0,
    };

    componentDidUpdate() {
        this.updateTooltipPosition();
    }

    updateTooltipPosition() {
        if (!this.state.text || !this.state.targetRect || !this.tooltipRef.current) {
            return;
        }

        const rect = this.tooltipRef.current.getBoundingClientRect();
        const position = getTooltipPosition(this.state.targetRect, {
            width: rect.width,
            height: rect.height,
        });

        if (Math.abs(position.x - this.state.x) > 0.5 || Math.abs(position.y - this.state.y) > 0.5) {
            this.setState(position);
        }
    }

    showTooltip(event: React.MouseEvent<HTMLElement>, dateLine: string, copy: string) {
        const targetRect = getTooltipTargetRect(event.currentTarget);
        const position = getTooltipPosition(targetRect);
        this.setState({
            text: {
                dateLine,
                copy,
            },
            targetRect,
            x: position.x,
            y: position.y,
        });
    }

    moveTooltip(event: React.MouseEvent<HTMLElement>) {
        if (!this.state.text) {
            return;
        }

        const targetRect = getTooltipTargetRect(event.currentTarget);
        this.setState({
            targetRect,
            ...getTooltipPosition(targetRect),
        });
    }

    hideTooltip() {
        this.setState({
            text: null,
            targetRect: null,
        });
    }

    renderTooltip() {
        if (!this.state.text) {
            return "";
        }

        return ReactDOM.createPortal(
            <div
                ref={this.tooltipRef}
                className="daily-stats-tooltip"
                style={{
                    left: `${this.state.x}px`,
                    top: `${this.state.y}px`,
                }}
            >
                <div className="daily-stats-tooltip-date">{this.state.text.dateLine}</div>
                <div className="daily-stats-tooltip-copy">{this.state.text.copy}</div>
            </div>,
            document.body
        );
    }

    getCountByDate() {
        return this.props.data.reduce((counts, value) => {
            counts[getDateKey(value.date)] = value.count;
            return counts;
        }, {} as Record<string, number>);
    }

    render() {
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const currentWeekStart = addDays(today, -((today.getDay() + 6) % 7));
        const counts = this.getCountByDate();
        let lastMonthLabel = "";

        return <div id="calendar-container">
            <div className="daily-stats-heatmap">
                <div className="daily-stats-weekday-labels">
                    {WEEKDAY_LABELS.map((label, index) => <div key={label}>
                        <span className="daily-stats-weekday-label-short">{WEEKDAY_SHORT_LABELS[index]}</span>
                        <span className="daily-stats-weekday-label-long">{label}</span>
                    </div>)}
                </div>
                <div className="daily-stats-week-rows">
                    {Array.from({ length: WEEK_COUNT }).map((_, weekIndex) => {
                        const weekStart = addDays(currentWeekStart, -weekIndex * 7);
                        const currentMonthLabel = getMonthLabel(weekStart);
                        const monthLabel = currentMonthLabel === lastMonthLabel ? "" : currentMonthLabel;

                        if (monthLabel) {
                            lastMonthLabel = currentMonthLabel;
                        }

                        return <div className="daily-stats-week-row" key={weekIndex}>
                            <div className="daily-stats-week-grid">
                                {WEEKDAY_LABELS.map((_, dayIndex) => {
                                    const date = addDays(weekStart, dayIndex);
                                    const key = getDateKey(date);
                                    const count = counts[key] || 0;
                                    const isFuture = date > today;

                                    if (isFuture) {
                                        return <div className="daily-stats-day-placeholder" key={key} />;
                                    }

                                    const hasCount = !isFuture && count > 0;
                                    const className = hasCount ? `color${getColorLevel(count)}` : "color-empty";
                                    const dateLabel = getDateLabel(date);
                                    const tooltipDateLine = getTooltipDateLine(date, count);
                                    const tooltipCopy = getCopyForCount(count, dateLabel);

                                    return <div
                                        className={`daily-stats-day ${className}`}
                                        key={key}
                                        onMouseEnter={(event) => this.showTooltip(event, tooltipDateLine, tooltipCopy)}
                                        onMouseMove={(event) => this.moveTooltip(event)}
                                        onMouseLeave={() => this.hideTooltip()}
                                    >
                                        {hasCount ? <span>{count}</span> : ""}
                                    </div>;
                                })}
                            </div>
                            <div className="daily-stats-month-label">{monthLabel}</div>
                        </div>;
                    })}
                </div>
            </div>
            {this.renderTooltip()}
        </div>
    }

}

export default Heatmap;
